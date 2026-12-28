/**
 * The audit events a security team watches (contracts: security-events.ts), of organisations with other people in them. Each is kept until someone has
 * looked at it (Settings, Security). The owners and admins hear about the ones worth a look in their inbox, and get a mail at once for the few that can't wait.
 */
import { securityChecks, securityLevel, securityWords, type HandleSecurityEvents, type OrgPolicyView, type SecurityEventItem, type SecurityEventsPage, type SecurityEventsQuery, type SecurityLevel, type SecurityOverview } from "@codechatter/contracts";
import { schema, type DbHandle } from "@codechatter/db";
import { Inject, Injectable, Logger } from "@nestjs/common";
import { and, arrayOverlaps, count, desc, eq, gte, inArray, isNotNull, isNull, lt, ne, or } from "drizzle-orm";
import type { Redis } from "ioredis";

import { auditItems } from "../audit/audit-items.js";
import { isGuest } from "../demo/guest-domain.js";
import { DB, VALKEY } from "../infra/tokens.js";
import { MailService } from "../mail/mail.service.js";
import { securityEventsTotal } from "../metrics/metrics.js";
import { NotificationsService } from "../notifications/notifications.service.js";
import { EXPIRED } from "../webhooks/webhooks.service.js";

export type Recorded = { id: string; createdAt: Date; orgId: string | null; actorId: string | null; action: string; targetType?: string; targetId?: string; data?: Record<string, unknown> };

/** The same thing by the same person is told once in this time. Every one of them is on the page. */
const TELL_AGAIN_SECONDS: Record<Exclude<SecurityLevel, "low">, number> = { high: 3600, medium: 24 * 3600 };
const LATELY_DAYS = 30;

const { auditEvents, member, organization, orgSso, rooms, securityEvents, user, webhookDeliveries: d, webhooks: w } = schema;

@Injectable()
export class SecurityService {
  private readonly logger = new Logger(SecurityService.name);

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(VALKEY) private readonly redis: Redis,
    private readonly notifications: NotificationsService,
    private readonly mail: MailService,
  ) {}

  /** After an audit event is written (AuditService). */
  async recorded(event: Recorded): Promise<void> {
    if (!event.orgId) return;
    const level = securityLevel(event.action, event.data);
    if (!level) return;
    securityEventsTotal.inc({ level });
    const { db } = this.handle;
    const [org] = await db.select({ name: organization.name, slug: organization.slug }).from(organization).where(eq(organization.id, event.orgId)).limit(1);
    // A personal workspace has nobody else to tell.
    if (!org || org.slug.startsWith("u-")) return;
    await db.insert(securityEvents).values({ id: event.id, orgId: event.orgId, level }).onConflictDoNothing();
    if (level === "low") return;
    // Not waited for: a mail server that's slow mustn't hold up what the person did.
    void this.tell(event, event.orgId, org.name, level).catch((error: unknown) => this.logger.warn(`not told of ${event.action}: ${String(error)}`));
  }

  private async tell(event: Recorded, orgId: string, orgName: string, level: Exclude<SecurityLevel, "low">): Promise<void> {
    const mark = `security-told:${orgId}:${level}:${event.action}:${event.actorId ?? ""}:${event.targetId ?? ""}`;
    if (!(await this.redis.set(mark, "1", "EX", TELL_AGAIN_SECONDS[level], "NX"))) return;
    const { db } = this.handle;
    try {
      const { title, next } = securityWords(event.action, event.data);
      const roomId = event.targetType === "room" ? (event.targetId ?? null) : null;
      // Whose account it is, when nobody says who did it: they're told on their own (account-events.service.ts).
      const about = event.actorId ?? (event.targetType === "user" ? (event.targetId ?? null) : null);
      const [admins, [person], [room]] = await Promise.all([
        db.select({ id: user.id, name: user.name, email: user.email }).from(member).innerJoin(user, eq(member.userId, user.id)).where(and(eq(member.organizationId, orgId), inArray(member.role, ["owner", "admin"]))),
        about ? db.select({ name: user.name }).from(user).where(eq(user.id, about)).limit(1) : [],
        roomId ? db.select({ name: rooms.name }).from(rooms).where(eq(rooms.id, roomId)).limit(1) : [],
      ]);
      await this.notifications.notify({ userIds: admins.map(({ id }) => id), type: "org.security", actorId: person ? about : null, roomId: room ? roomId : null, payload: { organisation: orgName, orgId, event: title } });
      if (level !== "high") return;
      const mail = { orgId, orgName, title, next, who: person?.name ?? null, room: room?.name ?? null, at: event.createdAt };
      // Whoever did it too: it may not have been them.
      const to = admins.filter(({ id, email }) => !isGuest(email) && !(event.action.startsWith("account.") && id === about));
      const sent = await Promise.allSettled(to.map((one) => this.mail.sendSecurityAlert(one, mail)));
      for (const one of sent) if (one.status === "rejected") this.logger.warn(`security mail not sent: ${String(one.reason)}`);
    } catch (error) {
      // Not told, so the next one tries again.
      await this.redis.del(mark);
      throw error;
    }
  }

  /** `rules`: its policies, with who and what they touch now (OrgPoliciesService). */
  async overview(orgId: string, { policy, effect }: OrgPolicyView): Promise<SecurityOverview> {
    const { db } = this.handle;
    const since = new Date(Date.now() - LATELY_DAYS * 24 * 3600 * 1000);
    const [open, lately, roles, [sso], sentOn, sent] = await Promise.all([
      db.select({ level: securityEvents.level, n: count() }).from(securityEvents).where(and(eq(securityEvents.orgId, orgId), isNull(securityEvents.handledAt), ne(securityEvents.level, "low"))).groupBy(securityEvents.level),
      db.select({ level: securityEvents.level, n: count() }).from(securityEvents).innerJoin(auditEvents, eq(auditEvents.id, securityEvents.id)).where(and(eq(securityEvents.orgId, orgId), gte(auditEvents.createdAt, since))).groupBy(securityEvents.level),
      db.select({ role: member.role }).from(member).where(eq(member.organizationId, orgId)),
      db.select({ id: orgSso.orgId }).from(orgSso).where(eq(orgSso.orgId, orgId)).limit(1),
      db.select({ id: w.id }).from(w).where(and(eq(w.orgId, orgId), eq(w.active, true), arrayOverlaps(w.events, ["security", "*"]))),
      // How the last of each ended. What was put aside while a webhook was paused says nothing about its address.
      db.selectDistinctOn([d.webhookId], { id: d.webhookId, status: d.status }).from(d).innerJoin(w, eq(w.id, d.webhookId))
        .where(and(eq(w.orgId, orgId), ne(d.status, "pending"), or(isNull(d.lastError), ne(d.lastError, EXPIRED)))).orderBy(d.webhookId, desc(d.createdAt), desc(d.id)),
    ]);
    const number = (rows: { level: SecurityLevel; n: number }[], level: SecurityLevel) => rows.find((row) => row.level === level)?.n ?? 0;
    return {
      open: { high: number(open, "high"), medium: number(open, "medium") },
      lately: { high: number(lately, "high"), medium: number(lately, "medium"), low: number(lately, "low") },
      checks: securityChecks({
        policy,
        withoutTwoFactor: effect.membersWithoutTwoFactor,
        owners: roles.filter(({ role }) => role.split(",").some((one) => one.trim() === "owner")).length,
        publicRooms: effect.publicRooms,
        guests: effect.guests,
        sso: Boolean(sso),
        sentOn: { hooks: sentOn.length, failing: sentOn.some(({ id }) => sent.find((last) => last.id === id)?.status === "failed") },
      }),
    };
  }

  /** Newest first. "Open" is what nobody has looked at, without the ones that are only kept for looking things up. */
  async events(orgId: string, query: SecurityEventsQuery): Promise<SecurityEventsPage> {
    const { db } = this.handle;
    const rows = await db.select({ id: securityEvents.id, level: securityEvents.level, at: securityEvents.handledAt, by: { id: user.id, name: user.name }, note: securityEvents.note })
      .from(securityEvents).leftJoin(user, eq(securityEvents.handledBy, user.id))
      .where(and(
        eq(securityEvents.orgId, orgId),
        query.level && eq(securityEvents.level, query.level),
        query.show === "open" ? and(isNull(securityEvents.handledAt), ne(securityEvents.level, "low")) : undefined,
        query.before ? lt(securityEvents.id, query.before) : undefined,
      )).orderBy(desc(securityEvents.id)).limit(query.limit + 1);
    const page = rows.slice(0, query.limit);
    const audited = page.length ? await auditItems(db, orgId, [inArray(auditEvents.id, page.map(({ id }) => id))], page.length) : [];
    const people = [...new Set(audited.flatMap((item) => (item.targetType === "user" && item.targetId && item.targetId !== item.actor?.id ? [item.targetId] : [])))];
    const names = new Map((people.length ? await db.select({ id: user.id, name: user.name }).from(user).where(inArray(user.id, people)) : []).map((one) => [one.id, one]));
    const state = new Map(page.map((row) => [row.id, row]));
    const items = audited.flatMap((item): SecurityEventItem[] => {
      const row = state.get(item.id);
      return row ? [{ ...item, level: row.level, about: (item.targetType === "user" && names.get(item.targetId ?? "")) || null, handled: row.at && { by: row.by, at: row.at.toISOString(), note: row.note } }] : [];
    });
    return { items, next: rows.length > page.length ? (page.at(-1)?.id ?? null) : null };
  }

  /** Which of these changed: one that someone else has looked at meanwhile keeps their name and their note. */
  async setHandled(orgId: string, userId: string, { ids, note, open }: HandleSecurityEvents): Promise<string[]> {
    const mine = and(eq(securityEvents.orgId, orgId), inArray(securityEvents.id, ids));
    const changed = await this.handle.db.update(securityEvents)
      .set(open ? { handledAt: null, handledBy: null, note: null } : { handledAt: new Date(), handledBy: userId, note: note || null })
      .where(and(mine, open ? isNotNull(securityEvents.handledAt) : isNull(securityEvents.handledAt)))
      .returning({ id: securityEvents.id });
    return changed.map(({ id }) => id);
  }
}
