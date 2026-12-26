/**
 * Tells an organisation's owners and admins when its month of AI tokens is nearly gone, and when it's gone and the AI has stopped: in
 * the inbox and the email digest, and in the audit log, so a webhook hears it too. Once each for a month and a budget, so raising the
 * budget starts it afresh.
 */
import { budgetReached, monthOf, readOrgPolicy } from "@codechatter/contracts";
import { schema, storedOrgPolicy, type DbHandle } from "@codechatter/db";
import { Inject, Injectable, Logger } from "@nestjs/common";
import { and, eq, inArray } from "drizzle-orm";
import type { Redis } from "ioredis";

import { AuditService } from "../audit/audit.service.js";
import { DB, VALKEY } from "../infra/tokens.js";
import { NotificationsService } from "../notifications/notifications.service.js";

/** Longer than any month, so that what was told is remembered to its end. */
const REMEMBER_SECONDS = 40 * 24 * 3600;

@Injectable()
export class AiBudgetAlerts {
  private readonly logger = new Logger(AiBudgetAlerts.name);

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(VALKEY) private readonly redis: Redis,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
  ) {}

  /** After tokens are counted in a room. A warning that can't be sent is logged, never allowed to fail what was counted. */
  async check(roomId: string, usedByOrg: (orgId: string) => Promise<number>, now = new Date()): Promise<void> {
    const { member, organization, rooms } = schema;
    const { db } = this.handle;
    try {
      const [room] = await db.select({ orgId: rooms.orgId, name: organization.name }).from(rooms).innerJoin(organization, eq(rooms.orgId, organization.id)).where(eq(rooms.id, roomId));
      if (!room) return;
      const budget = readOrgPolicy(await storedOrgPolicy(db, room.orgId)).aiMonthlyTokens;
      if (budget === null) return;
      const used = await usedByOrg(room.orgId);
      const percent = budgetReached(used, budget);
      if (percent === null) return;
      const month = monthOf(now).from.slice(0, 7);
      // Many answers can finish together: whoever sets the mark first tells people.
      const mark = `ai-budget:${room.orgId}:${month}:${budget}:${percent}`;
      if (!(await this.redis.set(mark, "1", "EX", REMEMBER_SECONDS, "NX"))) return;
      try {
        const admins = await db.select({ id: member.userId }).from(member).where(and(eq(member.organizationId, room.orgId), inArray(member.role, ["owner", "admin"])));
        await this.notifications.notify({ userIds: admins.map(({ id }) => id), type: "org.ai-budget", actorId: null, roomId: null, payload: { organisation: room.name, percent } });
      } catch (error) {
        // Not told, so the next answer tries again.
        await this.redis.del(mark);
        throw error;
      }
      await this.audit.record({ orgId: room.orgId, actorId: null, action: "org.ai-budget", targetType: "organization", targetId: room.orgId, data: { percent, used, budget, month } });
    } catch (error) {
      this.logger.warn(`AI budget not checked for room ${roomId}: ${String(error)}`);
    }
  }
}
