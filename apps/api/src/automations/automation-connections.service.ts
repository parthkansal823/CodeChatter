/**
 * A room's connections for automations (connections.ts): listed for anyone who can run its code, made, replaced and removed only by its owners, and tried
 * in the room's sandbox by the piece's own check. connections-vault.ts opens them for a run (RunnerClient), and nothing else ever sees them opened.
 */
import { MOST_CONNECTIONS, type AutomationConnection, type AutomationConnectionInput, type ConnectionValue } from "@codechatter/contracts";
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";

import { RoomsRepository } from "../rooms/rooms.repository.js";
import { RoomsService } from "../rooms/rooms.service.js";
import { SecretBox } from "../vault/secret-box.js";
import { RunnerClient } from "../runner/runner.client.js";
import { CONNECTIONS, entriesOf, openedValue, plainConnectionError, shownConnectionOf, storedOf } from "./connections.js";

export type ConnectionChange = { orgId: string | null; connection: AutomationConnection };

@Injectable()
export class AutomationConnectionsService {
  constructor(
    private readonly secrets: SecretBox,
    private readonly rooms: RoomsService,
    private readonly repository: RoomsRepository,
    private readonly runner: RunnerClient,
  ) {}

  /** Seeing the room's connections (not their secrets), and using them, is for those who can run its code; changing them is its owners'. */
  private async room(roomId: string, userId: string, action: "code.run" | "room.manage") {
    const found = await this.rooms.require(roomId, userId, action).catch((error: unknown) => {
      if (action === "room.manage" && error instanceof ForbiddenException) throw new ForbiddenException("Only the room's owners can add, change or remove its connections.");
      throw error;
    });
    if (found.room.kind === "interview") throw new ForbiddenException("This isn't available in an interview.");
    return found.room;
  }

  async list(roomId: string, userId: string): Promise<AutomationConnection[]> {
    const room = await this.room(roomId, userId, "code.run");
    return Object.entries(entriesOf(room.settings))
      .map(([name, stored]) => shownConnectionOf(name, stored))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  /** Adds a connection, or replaces one of that name; tried at once when asked. */
  async save(roomId: string, user: { id: string; name: string }, input: AutomationConnectionInput, test: boolean): Promise<ConnectionChange> {
    const room = await this.room(roomId, user.id, "room.manage");
    const all = entriesOf(room.settings);
    const earlier = all[input.name];
    const full = () => new ConflictException(`A room has up to ${MOST_CONNECTIONS} connections. Remove one first.`);
    if (!earlier && Object.keys(all).length >= MOST_CONNECTIONS) throw full();
    if (earlier && earlier.piece !== input.piece) throw new ConflictException(`"${input.name}" is already a connection for another piece. Choose another name.`);
    let stored = storedOf(input, { id: user.id, name: user.name }, (text) => this.secrets.seal("connection", roomId, text) as unknown as string, earlier);
    if (test) stored = { ...stored, lastTest: await this.check(roomId, user, input.piece, input.value) };
    if (!(await this.repository.addSettingEntry(roomId, CONNECTIONS, input.name, stored, { most: MOST_CONNECTIONS }))) throw full();
    return { orgId: room.orgId ?? null, connection: shownConnectionOf(input.name, stored) };
  }

  async remove(roomId: string, userId: string, name: string): Promise<ConnectionChange> {
    const room = await this.room(roomId, userId, "room.manage");
    const stored = entriesOf(room.settings)[name];
    if (!stored) throw new NotFoundException("That connection isn't in the room any more.");
    await this.repository.setSettingEntry(roomId, CONNECTIONS, name, null);
    return { orgId: room.orgId ?? null, connection: shownConnectionOf(name, stored) };
  }

  /** Tries a kept connection again, in the room's sandbox. Anyone who can use it can see whether it works. */
  async test(roomId: string, user: { id: string; name: string }, name: string): Promise<AutomationConnection> {
    const room = await this.room(roomId, user.id, "code.run");
    const stored = entriesOf(room.settings)[name];
    if (!stored) throw new NotFoundException("That connection isn't in the room any more.");
    const value = openedValue(stored, (sealed) => this.secrets.open("connection", roomId, sealed));
    if (!value) throw new BadRequestException("This connection can't be opened any more (the server's secret changed). Enter its details again.");
    const lastTest = await this.check(roomId, user, stored.piece, value);
    if (await this.repository.patchSettingEntry(roomId, CONNECTIONS, name, { lastTest }, { sealed: stored.sealed })) return shownConnectionOf(name, { ...stored, lastTest });
    // Given other details, or removed, while it was being tried: how that went is no longer about what's there.
    const now = entriesOf((await this.room(roomId, user.id, "code.run")).settings)[name];
    if (!now) throw new NotFoundException("That connection isn't in the room any more.");
    return shownConnectionOf(name, now);
  }

  private async check(roomId: string, user: { id: string; name: string }, piece: string, value: ConnectionValue): Promise<NonNullable<AutomationConnection["lastTest"]>> {
    try {
      const answer = (await this.runner.automations(roomId, { op: "test-connection", piece, value }, user)) as { valid?: boolean; error?: string | null };
      return { valid: answer.valid === true, error: answer.valid === true ? null : plainConnectionError(String(answer.error ?? "")), at: Date.now() };
    } catch (error) {
      // The sandbox's answer of "didn't work" comes back as a refusal (its error), worded by the piece's driver: said in words here too.
      return { valid: false, error: error instanceof Error ? plainConnectionError(error.message) : "The room's sandbox couldn't be reached.", at: Date.now() };
    }
  }
}
