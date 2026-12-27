/**
 * Joining an organisation without an invitation, for people with an address at a domain it has proved is its own and has opened to them (Settings, Single
 * sign-on). An address that was confirmed long ago may have stopped being theirs since, as when someone leaves a company, so unless the account is new, a link
 * sent there now has to be opened first. Nobody who left, or was taken out, comes back this way.
 */
import { joinOrganisation, takenOutByDirectory } from "@codechatter/auth";
import type { JoinableOrg, JoinedOrg } from "@codechatter/contracts";
import { emailDomain, schema, type Db, type DbHandle } from "@codechatter/db";
import { ForbiddenException, GoneException, Inject, Injectable } from "@nestjs/common";
import { and, eq, isNotNull, notExists } from "drizzle-orm";
import type { Redis } from "ioredis";
import { createHash, randomBytes } from "node:crypto";

import type { Env } from "../config/env.js";
import { DB, ENV, VALKEY } from "../infra/tokens.js";
import { MailService } from "../mail/mail.service.js";

const { member, orgLeft, orgSso, orgSsoDomains, organization, user } = schema;
/** An account this new confirmed its address just now. */
const FRESH_MS = 60 * 60_000;
const LINK_SECONDS = 60 * 60;

type Found = JoinableOrg & { email: string; person: string; fresh: boolean };

@Injectable()
export class JoinByDomainService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(VALKEY) private readonly redis: Redis,
    @Inject(ENV) private readonly env: Env,
    private readonly mail: MailService,
  ) {}

  /** The one this person may join: a domain is one organisation's at a time. */
  async open(userId: string): Promise<JoinableOrg | null> {
    const found = await this.find(this.handle.db, userId);
    return found && { id: found.id, name: found.name, domain: found.domain };
  }

  /** Joins, or sends the link that does. Null if it isn't open to them. */
  async ask(userId: string, orgId: string): Promise<(JoinedOrg & { domain: string }) | null> {
    const found = await this.find(this.handle.db, userId);
    if (found?.id !== orgId) return null;
    if (found.fresh) return (await this.join(userId, orgId, found.email)) && { joined: true, sentTo: null, domain: found.domain };
    const token = randomBytes(32).toString("base64url");
    await this.redis.set(this.key(token), JSON.stringify({ userId, orgId, email: found.email }), "EX", LINK_SECONDS);
    await this.mail.sendJoinOrganisation({ email: found.email, name: found.person, orgName: found.name, url: new URL(`/join-organisation?token=${token}`, this.env.APP_URL).href });
    return { joined: false, sentTo: found.email, domain: found.domain };
  }

  /** From the link in the email, signed in as whoever asked for it. */
  async confirm(userId: string, token: string): Promise<JoinableOrg> {
    const kept = await this.redis.get(this.key(token));
    if (!kept) throw new GoneException("That link has been used already, or is more than an hour old. Ask to join again from your rooms.");
    const asked = JSON.parse(kept) as { userId: string; orgId: string; email: string };
    // Left as it is, so the right person can still use it.
    if (asked.userId !== userId) throw new ForbiddenException("Someone else asked for that link. Sign in with the account it was sent to.");
    await this.redis.del(this.key(token));
    const joined = await this.join(userId, asked.orgId, asked.email);
    if (!joined) throw new GoneException("That organisation isn't open to you any more. Ask someone there to invite you.");
    return joined;
  }

  /** Asks everything again with the organisation held, as someone may be closing it or taking this person out. */
  private async join(userId: string, orgId: string, email: string): Promise<JoinableOrg | null> {
    return this.handle.db.transaction(async (tx) => {
      await tx.select({ id: organization.id }).from(organization).where(eq(organization.id, orgId)).for("update");
      const found = await this.find(tx as unknown as Db, userId);
      if (found?.id !== orgId || found.email !== email) return null;
      await joinOrganisation(tx, orgId, { id: userId, email });
      return { id: found.id, name: found.name, domain: found.domain };
    });
  }

  private async find(db: Db, userId: string): Promise<Found | null> {
    const [found] = await db
      .select({ id: organization.id, name: organization.name, domain: orgSsoDomains.domain, email: user.email, person: user.name, since: user.createdAt })
      .from(user)
      .innerJoin(orgSsoDomains, and(eq(orgSsoDomains.domain, emailDomain), isNotNull(orgSsoDomains.verifiedAt), eq(orgSsoDomains.joinable, true)))
      .innerJoin(organization, eq(organization.id, orgSsoDomains.orgId))
      .where(
        and(
          eq(user.id, userId),
          eq(user.emailVerified, true),
          notExists(db.select({ id: member.id }).from(member).where(and(eq(member.organizationId, organization.id), eq(member.userId, user.id)))),
          notExists(db.select({ id: orgLeft.userId }).from(orgLeft).where(and(eq(orgLeft.orgId, organization.id), eq(orgLeft.userId, user.id)))),
          // Its people come in through its provider, which makes them members.
          notExists(db.select({ id: orgSso.orgId }).from(orgSso).where(and(eq(orgSso.orgId, organization.id), eq(orgSso.required, true)))),
        ),
      )
      .limit(1);
    if (!found || (await takenOutByDirectory(db, found.id, userId))) return null;
    const { since, ...rest } = found;
    return { ...rest, fresh: Date.now() - since.getTime() < FRESH_MS };
  }

  /** Only what it hashes to is kept, so reading Valkey gives nobody a link. */
  private readonly key = (token: string) => `org:join:${createHash("sha256").update(token).digest("hex")}`;
}
