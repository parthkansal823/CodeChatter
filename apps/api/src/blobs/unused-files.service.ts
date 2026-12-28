import { schema, type DbHandle } from "@codechatter/db";
import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown } from "@nestjs/common";
import { and, asc, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";
import type { Redis } from "ioredis";
import { gunzipSync } from "node:zlib";

import type { Env } from "../config/env.js";
import { DB, ENV, ROOM_FILES, VALKEY } from "../infra/tokens.js";
import type { RoomFiles } from "./room-files.js";
import { letGoOfUnused, seeHashes } from "./unused-files.js";
import { UnusedMarks } from "./unused-marks.js";

const DAY_MS = 24 * 60 * 60_000;
const FIRST_MS = 10 * 60_000;
const EVERY_MS = 60 * 60_000;
/** One server does it, once a day. */
const LOCK = "files:unused-sweep";
const LOCK_MS = 23 * 60 * 60_000;
const PAGE = 200;

/** Which of the hashes nothing saved in the room names (unused-files.ts). */
export async function unnamedIn({ db, vault }: DbHandle, roomId: string, hashes: readonly string[]): Promise<Set<string>> {
  const { checkpoints, docSnapshots, docUpdates, roomRepos } = schema;
  const unseen = new Set(hashes);
  const ofRoom = (column: typeof docUpdates.docName | typeof docSnapshots.docName) => sql`${column} like ${`room:${roomId}:%`}`;
  // Edits before the documents' compacted state: one that's compacted meanwhile is then in what's read after it.
  for (let after = 0; ; ) {
    const rows = await db
      .select({ name: docUpdates.docName, seq: docUpdates.seq, update: docUpdates.update })
      .from(docUpdates)
      .leftJoin(docSnapshots, eq(docSnapshots.docName, docUpdates.docName))
      .where(and(ofRoom(docUpdates.docName), gt(docUpdates.seq, after), or(isNull(docSnapshots.seq), gt(docUpdates.seq, docSnapshots.seq))))
      .orderBy(asc(docUpdates.seq))
      .limit(PAGE);
    for (const { name, update } of rows) seeHashes(vault.openBytes("doc", name, update), unseen);
    if (rows.length < PAGE || unseen.size === 0) break;
    after = rows.at(-1)!.seq;
  }
  // One at a time: each can be the whole of a room's code.
  for (const { name } of await db.select({ name: docSnapshots.docName }).from(docSnapshots).where(ofRoom(docSnapshots.docName))) {
    if (unseen.size === 0) return unseen;
    const [row] = await db.select({ state: docSnapshots.state }).from(docSnapshots).where(eq(docSnapshots.docName, name));
    if (row) seeHashes(vault.openBytes("doc", name, row.state), unseen);
  }
  for (const { id } of await db.select({ id: checkpoints.id }).from(checkpoints).where(eq(checkpoints.roomId, roomId))) {
    if (unseen.size === 0) return unseen;
    const [row] = await db.select({ state: checkpoints.state }).from(checkpoints).where(eq(checkpoints.id, id));
    if (row) seeHashes(vault.openBytes("checkpoint", roomId, row.state), unseen);
  }
  // What the room's changes are compared with, and taken back to.
  const [repo] = await db.select({ files: roomRepos.files }).from(roomRepos).where(eq(roomRepos.roomId, roomId));
  if (repo) seeHashes(gunzipSync(vault.openBytes("repository", roomId, repo.files)), unseen);
  return unseen;
}

/**
 * Once a day, deletes the stored files that nothing in their room has named for UNUSED_FILES_DAYS: a chart that a program has drawn again since, a picture
 * that was replaced, an upload that went nowhere. What a checkpoint has stays, so History can always bring it back, and so does a deleted file, as
 * it's only hidden in the file tree. Interviews' rooms are left alone: their files are what someone is judged on.
 */
@Injectable()
export class UnusedFilesService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(UnusedFilesService.name);
  private timers: NodeJS.Timeout[] = [];
  private stopped = false;

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(ENV) private readonly env: Env,
    @Inject(VALKEY) private readonly redis: Redis,
    @Inject(ROOM_FILES) private readonly files: RoomFiles | null,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.files || this.env.UNUSED_FILES_DAYS === 0) return;
    const work = () => void this.daily().catch((error: unknown) => this.logger.warn(`looking for unused files stopped: ${String(error)}`));
    this.timers = [setTimeout(work, FIRST_MS), setInterval(work, EVERY_MS)];
    for (const timer of this.timers) timer.unref();
  }

  onApplicationShutdown(): void {
    this.stopped = true;
    for (const timer of this.timers) clearTimeout(timer);
  }

  private async daily(): Promise<void> {
    if ((await this.redis.set(LOCK, "1", "PX", LOCK_MS, "NX")) !== "OK") return;
    const { files } = this;
    if (!files) return;
    const { rooms } = schema;
    const seen = await files.rooms();
    const marks = new UnusedMarks(this.redis);
    let [gone, among] = [0, 0];
    for (let i = 0; i < seen.length; i += PAGE) {
      const wanted = and(inArray(rooms.id, seen.slice(i, i + PAGE)), eq(rooms.kind, "workspace"));
      for (const { id } of await this.handle.db.select({ id: rooms.id }).from(rooms).where(wanted)) {
        if (this.stopped) return;
        try {
          const went = await letGoOfUnused(id, { files, marks, unnamed: (room, hashes) => unnamedIn(this.handle, room, hashes) }, this.env.UNUSED_FILES_DAYS * DAY_MS);
          gone += went.length;
          among += went.length ? 1 : 0;
        } catch (error) {
          // What can't be read might name any of them.
          this.logger.warn(`unused files of ${id} were left: ${String(error)}`);
        }
      }
    }
    if (gone) this.logger.log(`deleted ${gone} stored files that ${among} ${among === 1 ? "room hasn't" : "rooms haven't"} used for ${this.env.UNUSED_FILES_DAYS} days`);
  }
}
