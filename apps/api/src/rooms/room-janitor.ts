import type { RoomFiles } from "../blobs/room-files.js";
import { schema, type DbHandle } from "@codechatter/db";
import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown } from "@nestjs/common";
import { inArray } from "drizzle-orm";

import { DB, ROOM_FILES } from "../infra/tokens.js";
import { RunnerClient } from "../runner/runner.client.js";

const FIRST_RUN_MS = 30_000;
const EVERY_MS = 6 * 60 * 60_000;
/** Files newer than this may be of a room that's still being made. */
const NEW_MS = 60 * 60_000;

/**
 * Keeps the runner's Docker host and the object store tidy: soon after start
 * and then every six hours, it sends the runner the rooms that exist, and the
 * runner removes the containers, volumes and networks of any others (left by a
 * deletion the runner missed, or a crash). It also deletes the binary files of
 * rooms that are gone. Deleting a room normally cleans up both at once.
 */
@Injectable()
export class RoomJanitor implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(RoomJanitor.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly runner: RunnerClient,
    @Inject(ROOM_FILES) private readonly files: RoomFiles | null,
  ) {}

  onApplicationBootstrap(): void {
    this.timer = setTimeout(() => void this.sweep(), FIRST_RUN_MS);
  }

  onApplicationShutdown(): void {
    if (this.timer) clearTimeout(this.timer);
  }

  async sweep(): Promise<string[]> {
    try {
      const rooms = await this.handle.db.select({ id: schema.rooms.id }).from(schema.rooms);
      const removed = await this.runner.prune(rooms.map((room) => room.id));
      if (removed.length) this.logger.log(`removed what was left of ${removed.length} deleted rooms: ${removed.join(", ")}`);
      await this.sweepObjects();
      return removed;
    } catch (error) {
      this.logger.warn(`room cleanup didn't run: ${String(error)}`);
      return [];
    } finally {
      this.timer = setTimeout(() => void this.sweep(), EVERY_MS);
    }
  }

  /** Delete the stored binary files of rooms that no longer exist. Returns their room codes. */
  async sweepObjects(): Promise<string[]> {
    if (!this.files) return [];
    try {
      const seen = (await this.files.rooms()).filter((id) => /^[A-Z0-9]{6}$/.test(id));
      if (!seen.length) return [];
      // Asked now, not with the runner's list above: a room made since then may already have files.
      const live = new Set(
        (await this.handle.db.select({ id: schema.rooms.id }).from(schema.rooms).where(inArray(schema.rooms.id, seen))).map((room) => room.id),
      );
      const gone: string[] = [];
      // A room made from a repository has its files a little before it's there itself, so what's this new waits for the next time.
      for (const id of seen) if (!live.has(id) && !(await this.files.hasNewFiles(id, new Date(Date.now() - NEW_MS)))) gone.push(id);
      let objects = 0;
      for (const id of gone) objects += await this.files.deleteRoom(id);
      if (gone.length) this.logger.log(`deleted ${objects} stored files of ${gone.length} deleted rooms: ${gone.join(", ")}`);
      return gone;
    } catch (error) {
      this.logger.warn(`stored-file cleanup didn't run: ${String(error)}`);
      return [];
    }
  }
}
