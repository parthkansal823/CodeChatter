/**
 * Deletes what an organisation has chosen not to keep (Settings, Policies): its rooms' chat and its audit log, past the days it set, and rooms nobody uses (unused-rooms.service.ts). Once a day for each
 * organisation, whichever API instance gets there first, and never within a day of the policies being saved, so a mistake can be taken back.
 */
import { readOrgPolicy, type OrgPolicy } from "@codechatter/contracts";
import { schema, type DbHandle } from "@codechatter/db";
import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown } from "@nestjs/common";
import { and, eq, lt, sql, type SQL } from "drizzle-orm";
import type { Redis } from "ioredis";

import { AuditService } from "../audit/audit.service.js";
import { DB, VALKEY } from "../infra/tokens.js";
import { UnusedRoomsService } from "./unused-rooms.service.js";

const DAY_MS = 86_400_000;
const FIRST_RUN_MS = 2 * 60_000;
const EVERY_MS = 60 * 60_000;
/** Rows deleted in one statement: small enough not to hold anyone up. */
const BATCH = 5_000;

export type Removed = { messages: number; events: number; rooms: number };

@Injectable()
export class RetentionService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(RetentionService.name);
  private timer: NodeJS.Timeout | null = null;
  private stopping = false;

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(VALKEY) private readonly redis: Redis,
    private readonly audit: AuditService,
    private readonly unused: UnusedRoomsService,
  ) {}

  onApplicationBootstrap(): void {
    this.timer = setTimeout(() => void this.tick(), FIRST_RUN_MS);
  }

  onApplicationShutdown(): void {
    this.stopping = true;
    if (this.timer) clearTimeout(this.timer);
  }

  private async tick(): Promise<void> {
    await this.run().catch((error: unknown) => this.logger.warn(`retention didn't run: ${String(error)}`));
    if (!this.stopping) this.timer = setTimeout(() => void this.tick(), EVERY_MS);
  }

  /** Every organisation that's due, or only `orgId`. */
  async run(now = new Date(), orgId?: string): Promise<Map<string, Removed>> {
    const { orgPolicies } = schema;
    const due = await this.handle.db
      .select({ orgId: orgPolicies.orgId, policy: orgPolicies.policy, setAt: orgPolicies.updatedAt })
      .from(orgPolicies)
      .where(
        and(
          lt(orgPolicies.updatedAt, new Date(now.getTime() - DAY_MS)),
          sql`(${orgPolicies.policy} ->> 'chatDays' is not null or ${orgPolicies.policy} ->> 'auditDays' is not null or ${orgPolicies.policy} ->> 'unusedRoomDays' is not null)`,
          orgId ? eq(orgPolicies.orgId, orgId) : undefined,
        ),
      );
    const done = new Map<string, Removed>();
    for (const row of due) {
      if (this.stopping) break;
      const key = `retention:${row.orgId}:${now.toISOString().slice(0, 10)}`;
      if ((await this.redis.set(key, "1", "EX", (2 * DAY_MS) / 1000, "NX")) === null) continue;
      try {
        done.set(row.orgId, await this.clean(row.orgId, readOrgPolicy(row.policy), row.setAt, now));
      } catch (error) {
        // The next hour tries again.
        await this.redis.del(key).catch(() => {});
        this.logger.warn(`retention failed for ${row.orgId}: ${String(error)}`);
      }
    }
    return done;
  }

  private async clean(orgId: string, { chatDays, auditDays, unusedRoomDays }: OrgPolicy, setAt: Date, now: Date): Promise<Removed> {
    const before = (days: number) => new Date(now.getTime() - days * DAY_MS).toISOString();
    const messages = chatDays === null ? 0 : await this.inBatches(sql`
      delete from messages where id in (
        select m.id from messages m join rooms r on r.id = m.room_id where r.org_id = ${orgId} and m.created_at < ${before(chatDays)}::timestamptz limit ${BATCH})`);
    const events = auditDays === null ? 0 : await this.inBatches(sql`
      delete from audit_events where id in (
        select id from audit_events where org_id = ${orgId} and created_at < ${before(auditDays)}::timestamptz limit ${BATCH})`);
    if (messages + events > 0) {
      await this.audit.record({ orgId, actorId: null, action: "org.retention", targetType: "organization", targetId: orgId, data: { messages, events, ...(chatDays !== null && { chatDays }), ...(auditDays !== null && { auditDays }) } });
    }
    // Each room deleted has an entry of its own.
    const rooms = unusedRoomDays === null ? 0 : (await this.unused.clean(orgId, unusedRoomDays, setAt, now)).deleted;
    return { messages, events, rooms };
  }

  private async inBatches(statement: SQL): Promise<number> {
    for (let total = 0; ; ) {
      const { count } = (await this.handle.db.execute(statement)) as unknown as { count: number };
      total += count;
      if (count < BATCH || this.stopping) return total;
    }
  }
}
