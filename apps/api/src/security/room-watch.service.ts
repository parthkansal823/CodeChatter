/**
 * What happens inside a room that its organisation should be able to see: a key written in the chat, text that tells an AI what to do, and pages put on the
 * web (collab sees those, and queues them here). What was found is never written down, only what kind of thing it was and where.
 */
import { knownSecrets, ROOM_AUDIT_QUEUE, RoomAudit, secretsToPeople, type Steered } from "@codechatter/contracts";
import { schema, type DbHandle } from "@codechatter/db";
import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { eq } from "drizzle-orm";
import type { Redis } from "ioredis";

import { RateLimiter } from "../ai/rate-limit.js";
import { AuditService } from "../audit/audit.service.js";
import { DB, VALKEY } from "../infra/tokens.js";

const TAKE_EVERY_MS = 2_000;
const TAKE = 50;
/** The AI is given the same file over and over. */
const STEERED_AGAIN_SECONDS = 7 * 24 * 3600;
const NOTHING_KNOWN = knownSecrets([]);

@Injectable()
export class RoomWatchService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RoomWatchService.name);
  private timer: ReturnType<typeof setInterval> | null = null;
  private taking = false;
  private readonly steeredLimiter: RateLimiter;

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(VALKEY) private readonly redis: Redis,
    private readonly audit: AuditService,
  ) {
    this.steeredLimiter = new RateLimiter(redis, { limit: 60, windowSeconds: 3600, prefix: "steered-told" });
  }

  onModuleInit() {
    this.timer = setInterval(() => void this.take().catch((error: unknown) => this.logger.warn(`rooms' events not taken: ${String(error)}`)), TAKE_EVERY_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** After a message is saved, whoever wrote it: nobody's sending waits for this. */
  chatLater(roomId: string, userId: string | null, text: string): void {
    void this.chat(roomId, userId, text).catch((error: unknown) => this.logger.warn(`chat not looked at: ${String(error)}`));
  }

  /** The browser asked before it was sent, so this one was meant, or came from somewhere that doesn't ask. */
  async chat(roomId: string, userId: string | null, text: string): Promise<void> {
    const kinds = [...new Set(secretsToPeople(text, NOTHING_KNOWN).map(({ what }) => what))];
    if (kinds.length) await this.record(roomId, userId, "secret.shared", { where: "chat", kinds });
  }

  /** `userId`: whose question it went with, or null for an automation's. Where it was is the room's word, so there's a limit to how much of it is written down. */
  async steered(roomId: string, userId: string | null, places: readonly Steered[]): Promise<void> {
    for (const { where, line, kind } of places) {
      const told = `steered-told:${roomId}:${where}:${line}`;
      if (!(await this.redis.set(told, "1", "EX", STEERED_AGAIN_SECONDS, "NX"))) continue;
      if (!(await this.steeredLimiter.hit(roomId)).allowed) return void (await this.redis.del(told));
      await this.record(roomId, userId, "ai.steered", { where, line, kind });
    }
  }

  /** What collab queued. Taken off the list first: one that can't be written is lost, not tried for ever. */
  async take(): Promise<void> {
    if (this.taking) return;
    this.taking = true;
    try {
      for (let batch = await this.redis.lpop(ROOM_AUDIT_QUEUE, TAKE); batch?.length; batch = batch.length === TAKE ? await this.redis.lpop(ROOM_AUDIT_QUEUE, TAKE) : null) {
        for (const text of batch) {
          const read = RoomAudit.safeParse(JSON.parse(text));
          if (read.success) await this.record(read.data.room, read.data.by, read.data.action, read.data.data);
        }
      }
    } finally {
      this.taking = false;
    }
  }

  private async record(roomId: string, userId: string | null, action: string, data: Record<string, unknown>): Promise<void> {
    const [room] = await this.handle.db.select({ orgId: schema.rooms.orgId }).from(schema.rooms).where(eq(schema.rooms.id, roomId)).limit(1);
    if (room) await this.audit.record({ orgId: room.orgId, actorId: userId, action, targetType: "room", targetId: roomId, data });
  }
}
