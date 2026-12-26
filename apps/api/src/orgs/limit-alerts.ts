/**
 * Tells an organisation's owners and admins when a month's limit is nearly used, and when it's gone: its AI tokens (the AI stops) and its
 * sandbox hours (stopped sandboxes don't start again). In the inbox and the email digest, and in the audit log, so a webhook hears it too.
 * Once each for a month and a limit, so raising the limit starts it afresh.
 */
import { budgetReached, monthOf, readOrgPolicy, type OrgPolicy } from "@codechatter/contracts";
import { schema, storedOrgPolicy, type DbHandle } from "@codechatter/db";
import { Inject, Injectable, Logger } from "@nestjs/common";
import { and, eq, inArray } from "drizzle-orm";
import type { Redis } from "ioredis";

import { AuditService } from "../audit/audit.service.js";
import { DB, VALKEY } from "../infra/tokens.js";
import { NotificationsService } from "../notifications/notifications.service.js";

/** Longer than any month, so that what was told is remembered to its end. */
const REMEMBER_SECONDS = 40 * 24 * 3600;

/** Each limit, in the unit its rule is set in: tokens, and hours. */
const LIMITS = {
  "org.ai-budget": { mark: "ai-budget", of: (policy: OrgPolicy) => policy.aiMonthlyTokens },
  "org.sandbox-hours": { mark: "sandbox-hours", of: (policy: OrgPolicy) => policy.sandboxMonthlyHours },
} as const;

@Injectable()
export class LimitAlerts {
  private readonly logger = new Logger(LimitAlerts.name);

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(VALKEY) private readonly redis: Redis,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
  ) {}

  /** After something is counted for an organisation. A warning that can't be sent is logged, never allowed to fail what was counted. */
  async check(limit: keyof typeof LIMITS, orgId: string, usedThisMonth: () => Promise<number>, now = new Date()): Promise<void> {
    const { member, organization } = schema;
    const { db } = this.handle;
    try {
      const budget = LIMITS[limit].of(readOrgPolicy(await storedOrgPolicy(db, orgId)));
      if (budget === null) return;
      const used = await usedThisMonth();
      const percent = budgetReached(used, budget);
      if (percent === null) return;
      const month = monthOf(now).from.slice(0, 7);
      // Many answers can finish together: whoever sets the mark first tells people.
      const mark = `${LIMITS[limit].mark}:${orgId}:${month}:${budget}:${percent}`;
      if (!(await this.redis.set(mark, "1", "EX", REMEMBER_SECONDS, "NX"))) return;
      try {
        const [org] = await db.select({ name: organization.name }).from(organization).where(eq(organization.id, orgId));
        const admins = await db.select({ id: member.userId }).from(member).where(and(eq(member.organizationId, orgId), inArray(member.role, ["owner", "admin"])));
        if (org) await this.notifications.notify({ userIds: admins.map(({ id }) => id), type: limit, actorId: null, roomId: null, payload: { organisation: org.name, percent } });
      } catch (error) {
        // Not told, so the next time something is counted tries again.
        await this.redis.del(mark);
        throw error;
      }
      await this.audit.record({ orgId, actorId: null, action: limit, targetType: "organization", targetId: orgId, data: { percent, used, budget, month } });
    } catch (error) {
      this.logger.warn(`${limit} not checked for ${orgId}: ${String(error)}`);
    }
  }
}
