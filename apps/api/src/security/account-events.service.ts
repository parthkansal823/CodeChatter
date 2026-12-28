/**
 * What happened to someone's account, told by the sign-in library (auth: account-watch.ts). It's written in the log of every organisation they're in, as
 * their account opens its rooms too, and the person gets a mail themself: if it wasn't them, they're the one who can stop it.
 */
import type { AccountEvent } from "@codechatter/auth";
import { browserName } from "@codechatter/contracts";
import { schema, type DbHandle } from "@codechatter/db";
import { Inject, Injectable, Logger } from "@nestjs/common";
import { and, eq, not, like } from "drizzle-orm";
import type { Redis } from "ioredis";

import { AuditService, type AuditEntry, type AuditFrom } from "../audit/audit.service.js";
import { AuthEvents } from "../auth/auth-events.js";
import { isGuest } from "../demo/guest-domain.js";
import { DB, VALKEY } from "../infra/tokens.js";
import { MailService } from "../mail/mail.service.js";
import { accountsLocked } from "../metrics/metrics.js";
import { NotificationsService } from "../notifications/notifications.service.js";
import { SeenPlaces } from "./seen-places.js";

/** Someone who keeps trying can lock an account all day; its owner is told once in that day. */
const LOCKED_AGAIN_SECONDS = 24 * 3600;

@Injectable()
export class AccountEventsService {
  private readonly logger = new Logger(AccountEventsService.name);
  private readonly seen: SeenPlaces;

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(VALKEY) private readonly redis: Redis,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly mail: MailService,
    auth: AuthEvents,
  ) {
    this.seen = new SeenPlaces(redis);
    // Not waited for: signing in doesn't wait for mail.
    auth.account = (event) => { void this.happened(event).catch((error: unknown) => this.logger.warn(`${event.did} not written down: ${String(error)}`)); };
  }

  async happened(event: AccountEvent): Promise<void> {
    const from = { ip: event.ip, userAgent: event.userAgent };
    const person = "userId" in event && { targetType: "user", targetId: event.userId };
    switch (event.did) {
      case "role":
        return this.audit.record({ orgId: event.orgId, actorId: event.by, action: "org.member.role", ...person, data: { role: event.role } }, from);
      case "accepted":
        return this.audit.record({ orgId: event.orgId, actorId: event.userId, action: "org.member.accept", ...person, data: { role: event.role } }, from);
      case "invited":
      case "invite-cancelled":
        return this.audit.record({ orgId: event.orgId, actorId: event.by, action: event.did === "invited" ? "org.invite" : "org.invite.cancel", targetType: "organization", targetId: event.orgId, data: { email: event.email, role: event.role } }, from);
      case "locked": {
        accountsLocked.inc();
        // Nobody knows who tried, so nobody is named as the one who did it.
        await this.everywhere(event.userId, { actorId: null, action: "account.locked", ...person }, from);
        if (await this.redis.set(`account-locked-told:${event.userId}`, "1", "EX", LOCKED_AGAIN_SECONDS, "NX")) await this.tell(event, "locked");
        return;
      }
      case "signed-in": {
        const browser = browserName(event.userAgent);
        if (!(await this.seen.isNew(event.userId, browser, event.ip)) || event.known) return;
        await this.everywhere(event.userId, { actorId: event.userId, action: "account.new-device", ...person, data: { browser } }, from);
        return this.tell(event, "new-device");
      }
      case "two-factor-off":
        await this.everywhere(event.userId, { actorId: event.userId, action: "account.two-factor-off", ...person }, from);
        return this.tell(event, "two-factor-off");
      case "password":
        await this.everywhere(event.userId, { actorId: event.userId, action: "account.password", ...person, data: { byLink: event.byLink } }, from);
        return this.tell(event, "password");
    }
  }

  /** In the log of each organisation this person is in with others, saying whether they run it. When there's none it's kept in nobody's, unless it's kept already. */
  async everywhere(userId: string, entry: Omit<AuditEntry, "orgId">, from?: AuditFrom, keepAlone = true): Promise<void> {
    const { member, organization } = schema;
    const orgs = await this.handle.db.select({ id: organization.id, role: member.role }).from(member).innerJoin(organization, eq(member.organizationId, organization.id))
      .where(and(eq(member.userId, userId), not(like(organization.slug, "u-%"))));
    if (!orgs.length && keepAlone) return this.audit.record({ ...entry, orgId: null }, from);
    for (const { id, role } of orgs) await this.audit.record({ ...entry, orgId: id, data: { ...entry.data, manages: role.split(",").some((one) => ["owner", "admin"].includes(one.trim())) } }, from);
  }

  private async tell(event: Extract<AccountEvent, { userId: string }>, notice: "locked" | "new-device" | "two-factor-off" | "password"): Promise<void> {
    const [person] = await this.handle.db.select({ email: schema.user.email, name: schema.user.name }).from(schema.user).where(eq(schema.user.id, event.userId)).limit(1);
    if (!person || isGuest(person.email)) return;
    const browser = browserName(event.userAgent);
    // The other two they've just done themself, in this app; if it wasn't them, whoever it was is the one looking at the inbox.
    if (notice === "locked" || notice === "new-device") {
      await this.notifications.notify({ userIds: [event.userId], type: `account.${notice}`, actorId: null, roomId: null, payload: notice === "new-device" ? { browser } : {} });
    }
    await this.mail.sendAccountNotice(person, { notice, browser, ip: event.ip, at: new Date() });
  }
}
