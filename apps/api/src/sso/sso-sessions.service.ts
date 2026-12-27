/**
 * Ends sign-ins made through an organisation's single sign-on when their time is up. They'd stop counting by themselves, but what's open on one (a room,
 * a call, a terminal) checks only as it opens: ending it closes those too. An organisation that shortens the time shortens it for whoever is in already.
 * It also hears about people connecting for the first time.
 */
import type { Auth, SsoOptions } from "@codechatter/auth";
import { schema, type DbHandle } from "@codechatter/db";
import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown } from "@nestjs/common";
import { eq, lt, or, sql } from "drizzle-orm";

import { AuditService } from "../audit/audit.service.js";
import { AuthEvents } from "../auth/auth-events.js";
import { AUTH, DB } from "../infra/tokens.js";
import { MailService } from "../mail/mail.service.js";

const EVERY_MS = 20_000;
const AT_ONCE = 200;
const { organization, orgSso, session } = schema;

@Injectable()
export class SsoSessionsService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(SsoSessionsService.name);
  private timer: NodeJS.Timeout | null = null;
  private stopping = false;

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(AUTH) private readonly auth: Auth,
    private readonly audit: AuditService,
    private readonly mail: MailService,
    events: AuthEvents,
  ) {
    events.connected = (input) => this.connected(input);
  }

  onApplicationBootstrap(): void {
    this.timer = setTimeout(() => void this.tick(), EVERY_MS);
  }

  onApplicationShutdown(): void {
    this.stopping = true;
    if (this.timer) clearTimeout(this.timer);
  }

  private async tick(): Promise<void> {
    await this.endOverdue().catch((error: unknown) => this.logger.warn(`sign-ins didn't end on time: ${String(error)}`));
    if (!this.stopping) this.timer = setTimeout(() => void this.tick(), EVERY_MS);
  }

  async endOverdue(): Promise<number> {
    const rows = await this.handle.db
      .select({ token: session.token })
      .from(session)
      .leftJoin(orgSso, eq(session.ssoProviderId, sql`'sso-' || ${orgSso.orgId}`))
      .where(or(lt(session.endsAt, sql`now()`), lt(session.createdAt, sql`now() - ${orgSso.sessionHours} * interval '1 hour'`)))
      .limit(AT_ONCE);
    const { internalAdapter } = await this.auth.$context;
    for (const { token } of rows) await internalAdapter.deleteSession(token);
    return rows.length;
  }

  private async connected({ orgId, person, newAccount, joined }: Parameters<NonNullable<SsoOptions["onConnected"]>>[0]): Promise<void> {
    await this.audit.record({ orgId, actorId: person.id, action: "org.sso.connect", targetType: "user", targetId: person.id, data: { newAccount, joined } });
    if (newAccount) return;
    // An account that was there can now be opened by the organisation's provider. Its person should know, even if it was them.
    const [org] = await this.handle.db.select({ name: organization.name }).from(organization).where(eq(organization.id, orgId)).limit(1);
    if (org) await this.mail.sendSsoConnected({ email: person.email, name: person.name, orgName: org.name });
  }
}
