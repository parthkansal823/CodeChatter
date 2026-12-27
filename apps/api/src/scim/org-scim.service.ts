/**
 * An organisation's connection to its company's directory: the token the directory signs in with, how it stands, and which of its groups are admins.
 * What the directory does with it is packages/auth's scim.ts. Only the token's hash is kept.
 */
import { createHash, randomBytes } from "node:crypto";

import type { DirectoryChange, Scim } from "@codechatter/auth";
import { DIRECTORY_TOKEN_PREFIX, SCIM_GROUPS_SHOWN, type OrgScimView } from "@codechatter/contracts";
import { schema, type DbHandle } from "@codechatter/db";
import { ConflictException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { and, asc, count, eq, isNotNull, lt, or, isNull, sql } from "drizzle-orm";

import type { Env } from "../config/env.js";
import { DB, ENV, SCIM } from "../infra/tokens.js";

const { orgScim, orgSsoDomains, scimGroup, scimGroupMember, scimUser, user } = schema;
const TOKEN = new RegExp(`^${DIRECTORY_TOKEN_PREFIX}[A-Za-z0-9_-]{43}$`);
const hashOf = (token: string) => createHash("sha256").update(token).digest("hex");

@Injectable()
export class OrgScimService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(ENV) private readonly env: Env,
    @Inject(SCIM) private readonly scim: Scim,
  ) {}

  async view(orgId: string): Promise<OrgScimView> {
    const { db } = this.handle;
    const [[found], [people], groups] = await Promise.all([
      db.select({ row: orgScim, by: user.name }).from(orgScim).leftJoin(user, eq(user.id, orgScim.createdBy)).where(eq(orgScim.orgId, orgId)).limit(1),
      db
        .select({ active: sql<number>`(count(*) filter (where ${scimUser.active}))::int`, out: sql<number>`(count(*) filter (where not ${scimUser.active}))::int` })
        .from(scimUser)
        .where(eq(scimUser.provisioningDomainId, orgId)),
      db
        .select({ id: scimGroup.id, name: scimGroup.displayName, people: count(scimGroupMember.id) })
        .from(scimGroup)
        .leftJoin(scimGroupMember, eq(scimGroupMember.groupId, scimGroup.id))
        .where(eq(scimGroup.provisioningDomainId, orgId))
        .groupBy(scimGroup.id)
        .orderBy(asc(sql`lower(${scimGroup.displayName})`))
        .limit(SCIM_GROUPS_SHOWN),
    ]);
    const chosen = found?.row.adminGroupId ?? null;
    return {
      address: new URL("/api/scim/v2", this.env.APP_URL).href,
      token: found ? { end: found.row.tokenEnd, madeAt: found.row.tokenAt.toISOString(), madeBy: found.by, lastUsedAt: found.row.lastUsedAt?.toISOString() ?? null } : null,
      people: people ?? { active: 0, out: 0 },
      groups,
      admins: chosen ? { id: chosen, name: groups.find((group) => group.id === chosen)?.name ?? (await this.group(orgId, chosen)) } : null,
      refused: found?.row.refused ? { why: found.row.refused.why, at: found.row.refused.at } : null,
    };
  }

  private async proved(orgId: string): Promise<boolean> {
    const [one] = await this.handle.db.select({ domain: orgSsoDomains.domain }).from(orgSsoDomains).where(and(eq(orgSsoDomains.orgId, orgId), isNotNull(orgSsoDomains.verifiedAt))).limit(1);
    return Boolean(one);
  }

  private async group(orgId: string, id: string): Promise<string | null> {
    const [one] = await this.handle.db.select({ name: scimGroup.displayName }).from(scimGroup).where(and(eq(scimGroup.provisioningDomainId, orgId), eq(scimGroup.id, id))).limit(1);
    return one?.name ?? null;
  }

  /** A new token. One that was there stops working at once; what the directory has told us stays. */
  async makeToken(orgId: string, userId: string): Promise<{ token: string; replaced: boolean }> {
    if (!(await this.proved(orgId))) throw new ConflictException("Prove a domain first. The directory can only add people with an address there.");
    const token = DIRECTORY_TOKEN_PREFIX + randomBytes(32).toString("base64url");
    const now = new Date();
    const values = { tokenHash: hashOf(token), tokenEnd: token.slice(-4), tokenAt: now, createdBy: userId, lastUsedAt: null, refused: null, updatedAt: now };
    const [before] = await this.handle.db.select({ orgId: orgScim.orgId }).from(orgScim).where(eq(orgScim.orgId, orgId)).limit(1);
    await this.handle.db.insert(orgScim).values({ orgId, ...values }).onConflictDoUpdate({ target: orgScim.orgId, set: values });
    return { token, replaced: Boolean(before) };
  }

  /** Whose directory this is. */
  async organisationOf(token: string): Promise<string | null> {
    if (!TOKEN.test(token)) return null;
    const { db } = this.handle;
    const [found] = await db.select({ orgId: orgScim.orgId }).from(orgScim).where(eq(orgScim.tokenHash, hashOf(token))).limit(1);
    if (!found) return null;
    // To the minute is enough, and a directory going through everyone doesn't write each time.
    await db
      .update(orgScim)
      .set({ lastUsedAt: new Date() })
      .where(and(eq(orgScim.orgId, found.orgId), or(isNull(orgScim.lastUsedAt), lt(orgScim.lastUsedAt, sql`now() - interval '1 minute'`))));
    return found.orgId;
  }

  async noteRefused(orgId: string, refused: { who: string; why: string }): Promise<void> {
    await this.handle.db.update(orgScim).set({ refused: { ...refused, at: new Date().toISOString() } }).where(eq(orgScim.orgId, orgId));
  }

  async setAdmins(orgId: string, groupId: string | null): Promise<{ name: string | null; changes: DirectoryChange[] }> {
    const name = groupId && (await this.group(orgId, groupId));
    if (groupId && name === null) throw new NotFoundException("The directory has no such group any more.");
    const [on] = await this.handle.db.update(orgScim).set({ adminGroupId: groupId, updatedAt: new Date() }).where(eq(orgScim.orgId, orgId)).returning({ orgId: orgScim.orgId });
    if (!on) throw new ConflictException("Connect your directory first.");
    return { name, changes: await this.scim.matchRoles(orgId) };
  }

  /** Stops it, and forgets what it said about people. They stay members, as they are. */
  async disconnect(orgId: string): Promise<boolean> {
    const [there] = await this.handle.db.select({ orgId: orgScim.orgId }).from(orgScim).where(eq(orgScim.orgId, orgId)).limit(1);
    if (there) await this.scim.forget(orgId);
    return Boolean(there);
  }
}
