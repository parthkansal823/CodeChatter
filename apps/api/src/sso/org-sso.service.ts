/**
 * An organisation's single sign-on: its domains, its identity provider and what it asks for. Signing in itself is the sign-in library's and
 * packages/auth sso.ts's, which read what's saved here. The client secret is sealed (vault/secret-box.ts) and never sent to a page.
 */
import { randomBytes } from "node:crypto";

import { ssoProviderId, ssoRedirectUri, type Auth } from "@codechatter/auth";
import type { OrgSsoInput, OrgSsoRules, OrgSsoView } from "@codechatter/contracts";
import { emailDomain, isOwnerRow, schema, type DbHandle } from "@codechatter/db";
import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { and, asc, count, eq, exists, inArray, isNotNull, isNull, ne, notExists, or, sql, type SQL } from "drizzle-orm";

import { privateHosts } from "../ai/internet-fetch.js";
import type { Env } from "../config/env.js";
import { AUTH, DB, ENV } from "../infra/tokens.js";
import { SecretBox } from "../vault/secret-box.js";
import { discover, ProviderRefusedError } from "./discovery.js";
import { proofOf, tokensAt } from "./domain-proof.js";

const { account, member, orgSso, orgSsoDomains, session, user } = schema;
const MAX_DOMAINS = 20;

@Injectable()
export class OrgSsoService {
  private readonly hosts: string[];

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(ENV) private readonly env: Env,
    @Inject(AUTH) private readonly auth: Auth,
    private readonly secrets: SecretBox,
  ) {
    this.hosts = privateHosts(env.SSO_PRIVATE_HOSTS);
  }

  async view(orgId: string): Promise<OrgSsoView> {
    const { db } = this.handle;
    const provider = ssoProviderId(orgId);
    const [[found], domains, [people]] = await Promise.all([
      db.select({ row: orgSso, by: user.name }).from(orgSso).leftJoin(user, eq(orgSso.updatedBy, user.id)).where(eq(orgSso.orgId, orgId)).limit(1),
      db.select().from(orgSsoDomains).where(eq(orgSsoDomains.orgId, orgId)).orderBy(asc(orgSsoDomains.createdAt), asc(orgSsoDomains.domain)),
      db
        .select({
          members: count(),
          connected: sql<number>`(count(*) filter (where ${this.has(eq(account.providerId, provider))}))::int`,
          onlyThisWay: sql<number>`(count(*) filter (where ${this.has(eq(account.providerId, provider))} and not ${this.otherWay(provider)}))::int`,
          elsewhere: sql<number>`(count(*) filter (where not ${this.atOwnDomain(orgId)}))::int`,
        })
        .from(member)
        .innerJoin(user, eq(user.id, member.userId))
        .where(eq(member.organizationId, orgId)),
    ]);
    const proved = domains.find((one) => one.verifiedAt);
    return {
      domains: domains.map((one) => ({ domain: one.domain, record: proofOf(one.domain, one.token), verifiedAt: one.verifiedAt?.toISOString() ?? null, joinable: one.joinable })),
      provider: found
        ? {
            name: found.row.name,
            issuer: found.row.issuer,
            clientId: found.row.clientId,
            unreadable: this.secrets.open("org-sso", orgId, found.row.clientSecretSealed) === null,
            updatedBy: found.by,
            updatedAt: found.row.updatedAt.toISOString(),
          }
        : null,
      required: found?.row.required ?? false,
      sessionHours: (found?.row.sessionHours ?? 24) as OrgSsoRules["sessionHours"],
      redirectUri: ssoRedirectUri(this.env.APP_URL, orgId),
      signInUrl: found && proved ? new URL(`/sign-in?sso=${proved.domain}`, this.env.APP_URL).href : null,
      people: people ?? { members: 0, connected: 0, onlyThisWay: 0, elsewhere: 0 },
    };
  }

  async save(orgId: string, userId: string, input: OrgSsoInput): Promise<void> {
    const { db } = this.handle;
    const [row] = await db.select().from(orgSso).where(eq(orgSso.orgId, orgId)).limit(1);
    const found = await discover(input.issuer, this.hosts).catch((error: unknown) => {
      throw error instanceof ProviderRefusedError ? new BadRequestException(error.message) : error;
    });
    const same = row?.issuer === found.issuer && row.clientId === input.clientId;
    if (row && !same && (await this.connected(orgId)) > 0) {
      // The same person has another name at another provider, and theirs here would then be someone else's.
      throw new ConflictException("People already sign in through this provider. Disconnect it first, then connect the new one.");
    }
    // A saved secret is never sent somewhere it wasn't given for.
    const secret = input.clientSecret ?? (same ? this.secrets.open("org-sso", orgId, row.clientSecretSealed) : null);
    if (!secret) throw new BadRequestException(same ? "The saved secret can't be read any more. Enter it again." : "Enter the client secret.");
    const values = { name: input.name, issuer: found.issuer, clientId: input.clientId, clientSecretSealed: this.secrets.seal("org-sso", orgId, secret), endpoints: found.endpoints, updatedBy: userId, updatedAt: new Date() };
    await db.insert(orgSso).values({ orgId, ...values }).onConflictDoUpdate({ target: orgSso.orgId, set: values });
    await this.clearWay(orgId);
  }

  async setRules(orgId: string, rules: OrgSsoRules): Promise<{ changed: boolean; signedOut: number }> {
    const { db } = this.handle;
    const [row] = await db.select().from(orgSso).where(eq(orgSso.orgId, orgId)).limit(1);
    if (!row) throw new ConflictException("Connect your provider first.");
    if (rules.required && !row.required && (await this.connected(orgId)) === 0) throw new ConflictException("Sign in with it once yourself first. Asking everyone for a way in that doesn't work would lock them out.");
    if (rules.required === row.required && rules.sessionHours === row.sessionHours) return { changed: false, signedOut: 0 };
    await db.update(orgSso).set({ required: rules.required, sessionHours: rules.sessionHours, updatedAt: new Date() }).where(eq(orgSso.orgId, orgId));
    return { changed: true, signedOut: rules.required && !row.required ? await this.endOtherSignIns(orgId) : 0 };
  }

  /** Forgets the provider, who was who there, and every sign-in made through it. */
  async disconnect(orgId: string): Promise<boolean> {
    const provider = ssoProviderId(orgId);
    const gone = await this.handle.db.transaction(async (tx) => {
      const rows = await tx.delete(orgSso).where(eq(orgSso.orgId, orgId)).returning({ orgId: orgSso.orgId });
      if (rows.length) await tx.delete(account).where(eq(account.providerId, provider));
      return rows.length > 0;
    });
    if (gone) await this.end(eq(session.ssoProviderId, provider));
    return gone;
  }

  async addDomain(orgId: string, domain: string): Promise<boolean> {
    const { db } = this.handle;
    const [{ there } = { there: 0 }] = await db.select({ there: count() }).from(orgSsoDomains).where(eq(orgSsoDomains.orgId, orgId));
    if (there >= MAX_DOMAINS) throw new ConflictException(`An organisation can have ${MAX_DOMAINS} domains.`);
    const added = await db.insert(orgSsoDomains).values({ orgId, domain, token: randomBytes(20).toString("base64url") }).onConflictDoNothing({ target: [orgSsoDomains.orgId, orgSsoDomains.domain] }).returning({ domain: orgSsoDomains.domain });
    return added.length > 0;
  }

  async removeDomain(orgId: string, domain: string): Promise<boolean> {
    const gone = await this.handle.db.delete(orgSsoDomains).where(and(eq(orgSsoDomains.orgId, orgId), eq(orgSsoDomains.domain, domain))).returning({ domain: orgSsoDomains.domain });
    return gone.length > 0;
  }

  async setJoinable(orgId: string, domain: string, joinable: boolean): Promise<boolean> {
    const { db } = this.handle;
    const which = and(eq(orgSsoDomains.orgId, orgId), eq(orgSsoDomains.domain, domain));
    const [row] = await db.select({ joinable: orgSsoDomains.joinable }).from(orgSsoDomains).where(which).limit(1);
    if (!row) throw new NotFoundException("That domain isn't on the list.");
    if (row.joinable === joinable) return false;
    const done = await db.update(orgSsoDomains).set({ joinable }).where(joinable ? and(which, isNotNull(orgSsoDomains.verifiedAt)) : which).returning({ domain: orgSsoDomains.domain });
    if (!done.length) throw new ConflictException("Prove that the domain is yours first.");
    return true;
  }

  /**
   * Looks for the record. A domain is one organisation's at a time, and DNS says whose: when another had proved it and its record is gone, it moves.
   * `from` is that other one.
   */
  async checkDomain(orgId: string, domain: string): Promise<{ proved: boolean; from: string | null }> {
    const { db } = this.handle;
    const [row] = await db.select().from(orgSsoDomains).where(and(eq(orgSsoDomains.orgId, orgId), eq(orgSsoDomains.domain, domain))).limit(1);
    if (!row) throw new NotFoundException("That domain isn't on the list.");
    if (row.verifiedAt) return { proved: false, from: null };
    const tokens = await tokensAt(domain, this.env.SSO_DNS_SERVER);
    const { name } = proofOf(domain, row.token);
    if (tokens === null) throw new ConflictException(`The DNS for ${domain} didn't answer. Try again in a minute.`);
    if (!tokens.includes(row.token)) {
      throw new ConflictException(tokens.length ? `${name} has a record, but not this one. Copy the value again.` : `There's no record at ${name} yet. New ones can take up to an hour to be seen.`);
    }
    const moved = await db.transaction(async (tx) => {
      const [other] = await tx.select().from(orgSsoDomains).where(and(eq(orgSsoDomains.domain, domain), ne(orgSsoDomains.orgId, orgId), isNotNull(orgSsoDomains.verifiedAt))).for("update");
      if (other && tokens.includes(other.token)) throw new ConflictException("Another organisation here has proved that domain too. Remove its record from your DNS, then check again.");
      if (other) await tx.update(orgSsoDomains).set({ verifiedAt: null, joinable: false }).where(and(eq(orgSsoDomains.domain, domain), eq(orgSsoDomains.orgId, other.orgId)));
      await tx.update(orgSsoDomains).set({ verifiedAt: new Date() }).where(and(eq(orgSsoDomains.domain, domain), eq(orgSsoDomains.orgId, orgId)));
      return other?.orgId ?? null;
    });
    await this.clearWay(orgId);
    return { proved: true, from: moved };
  }

  /** Ends sign-ins, so what was open on them closes too. How many. */
  async end(which: SQL | undefined): Promise<number> {
    const tokens = await this.handle.db.select({ token: session.token }).from(session).where(which);
    const { internalAdapter } = await this.auth.$context;
    for (const { token } of tokens) await internalAdapter.deleteSession(token);
    return tokens.length;
  }

  private async connected(orgId: string): Promise<number> {
    const [found] = await this.handle.db.select({ there: count() }).from(account).where(eq(account.providerId, ssoProviderId(orgId)));
    return found?.there ?? 0;
  }

  /** Members now asked to come in through the provider, who are signed in another way. */
  private endOtherSignIns(orgId: string): Promise<number> {
    const held = this.handle.db.select({ id: user.id }).from(member).innerJoin(user, eq(user.id, member.userId)).where(and(eq(member.organizationId, orgId), sql`not ${isOwnerRow}`, this.atOwnDomain(orgId)));
    return this.end(and(inArray(session.userId, held), isNull(session.impersonatedBy), or(isNull(session.ssoProviderId), ne(session.ssoProviderId, ssoProviderId(orgId)))));
  }

  /**
   * Someone may have made an account with an address here and never confirmed it. It might not be the address's owner, and an unconfirmed account isn't
   * connected to a provider. The organisation has proved every address at the domain is its own, so it's confirmed, and the password nobody could
   * sign in with yet goes. Accounts that can be signed in to are left alone.
   */
  private async clearWay(orgId: string): Promise<void> {
    const { db } = this.handle;
    const [live] = await db.select({ orgId: orgSso.orgId }).from(orgSso).where(eq(orgSso.orgId, orgId)).limit(1);
    if (!live) return;
    const other = db.select({ id: account.id }).from(account).where(and(eq(account.userId, user.id), ne(account.providerId, "credential")));
    await db.transaction(async (tx) => {
      const stuck = await tx.select({ id: user.id }).from(user).where(and(eq(user.emailVerified, false), this.atOwnDomain(orgId), notExists(other))).for("update");
      if (!stuck.length) return;
      const ids = stuck.map((one) => one.id);
      await tx.delete(account).where(and(inArray(account.userId, ids), eq(account.providerId, "credential")));
      await tx.update(user).set({ emailVerified: true }).where(inArray(user.id, ids));
    });
  }

  /** For queries of `user`: their address is at one of the organisation's proved domains. */
  private atOwnDomain(orgId: string): SQL {
    return exists(this.handle.db.select({ domain: orgSsoDomains.domain }).from(orgSsoDomains).where(and(eq(orgSsoDomains.orgId, orgId), isNotNull(orgSsoDomains.verifiedAt), eq(orgSsoDomains.domain, emailDomain))));
  }

  private has(which: SQL | undefined): SQL {
    return exists(this.handle.db.select({ id: account.id }).from(account).where(and(eq(account.userId, user.id), which)));
  }

  private otherWay(provider: string): SQL {
    return this.has(and(ne(account.providerId, provider), or(ne(account.providerId, "credential"), sql`coalesce(${account.password}, '') <> ''`)));
  }
}
