/** Sockets that outlive their permission check: closed when their person's rights no longer cover them. */
import type { RoomAccessChange, RoomRole } from "@codechatter/contracts";
import { Injectable } from "@nestjs/common";

import { RoomsService } from "../rooms/rooms.service.js";

/**
 * Rights are read, and then the socket that rests on them starts, sometimes after a sandbox has woken. A change in between finds nothing to close, so
 * changes are remembered this long, and a socket that starts after one is asked about again.
 */
const REMEMBER_MS = 10 * 60_000;

type Watched = { userId: string; stillAllowed: (role: RoomRole) => boolean; close: () => void; sessionId: string };

/**
 * Terminals, language servers, the debugger and what a preview has open check rights once, when
 * they connect, and then just pipe bytes. Each registers here. When the API hears a room's rights
 * changed (RoomsService.accessChanged, on Valkey, so every instance hears), it asks again for the
 * sockets concerned, and closes those that may no longer stay.
 */
@Injectable()
export class LiveSockets {
  private readonly byRoom = new Map<string, Set<Watched>>();
  private readonly listeners = new Set<(change: RoomAccessChange) => void>();
  private readonly endListeners = new Set<(sessionId: string) => void>();
  /** What changed lately (a room, one person in it, or a sign-in that ended), and when: the oldest first. */
  private readonly lately = new Map<string, number>();

  constructor(private readonly rooms: RoomsService) {}

  /** `sessionId`: the sign-in it was opened with. Returns how to stop watching: call it when the socket closes. */
  watch(roomId: string, userId: string, stillAllowed: Watched["stillAllowed"], close: Watched["close"], sessionId: string): () => void {
    const watched: Watched = { userId, stillAllowed, close, sessionId };
    const inRoom = this.byRoom.get(roomId) ?? new Set<Watched>();
    inRoom.add(watched);
    this.byRoom.set(roomId, inRoom);
    if (this.endedLately(sessionId) || this.changedLately(roomId, userId)) {
      // Once whoever asked has what this gives back: closing uses it.
      queueMicrotask(() => {
        if (!inRoom.has(watched)) return;
        if (this.endedLately(sessionId)) close();
        else void this.ask(roomId, watched);
      });
    }
    return () => {
      inRoom.delete(watched);
      if (inRoom.size === 0 && this.byRoom.get(roomId) === inRoom) this.byRoom.delete(roomId);
    };
  }

  /** For whatever else remembers an answer (the preview's short cache of who may look). */
  onChange(listener: (change: RoomAccessChange) => void): void {
    this.listeners.add(listener);
  }

  /** The same, for what's remembered about a sign-in. */
  onSessionEnded(listener: (sessionId: string) => void): void {
    this.endListeners.add(listener);
  }

  /** That session was signed out: its sockets go, and the same person's other devices stay. */
  sessionEnded(sessionId: string): void {
    this.note(`session:${sessionId}`);
    for (const listener of this.endListeners) listener(sessionId);
    for (const inRoom of this.byRoom.values()) for (const socket of [...inRoom]) if (socket.sessionId === sessionId) socket.close();
  }

  /** Whether this person's rights in the room may have changed since they were last read. */
  changedLately(roomId: string, userId: string): boolean {
    return this.isLate(`room:${roomId}`) || this.isLate(`room:${roomId}:${userId}`);
  }

  endedLately(sessionId: string): boolean {
    return this.isLate(`session:${sessionId}`);
  }

  private isLate(key: string): boolean {
    return Date.now() - (this.lately.get(key) ?? -Infinity) < REMEMBER_MS;
  }

  private note(key: string): void {
    const now = Date.now();
    for (const [old, at] of this.lately) {
      if (now - at < REMEMBER_MS) break;
      this.lately.delete(old);
    }
    // Last again: the map keeps the order things were put in.
    this.lately.delete(key);
    this.lately.set(key, now);
  }

  async recheck(change: RoomAccessChange): Promise<void> {
    this.note(change.userId ? `room:${change.roomId}:${change.userId}` : `room:${change.roomId}`);
    for (const listener of this.listeners) listener(change);
    const watched = [...(this.byRoom.get(change.roomId) ?? [])].filter((socket) => !change.userId || socket.userId === change.userId);
    await Promise.all(watched.map((socket) => this.ask(change.roomId, socket)));
  }

  /** Closes it if its person may no longer have it. */
  private async ask(roomId: string, socket: Watched): Promise<void> {
    const role = await this.rooms.require(roomId, socket.userId, "room.view").then(
      (found) => found.role,
      () => null,
    );
    if (!role || !socket.stillAllowed(role)) socket.close();
  }
}
