/** Who has to come in through their organisation's single sign-on (auth: sso.ts). */
import { and, eq, isNotNull, sql } from "drizzle-orm";

import type { Db } from "./client.js";
import * as schema from "./schema/index.js";

export type SsoOrg = { orgId: string; name: string; required: boolean };

/** The organisations that ask this person to sign in through them only: they're a member there, not an owner, with an address at a domain it has proved. */
export async function ssoHolds(db: Db, userId: string): Promise<SsoOrg[]> {
  const { member, orgSso, orgSsoDomains, user } = schema;
  return db
    .select({ orgId: orgSso.orgId, name: orgSso.name, required: orgSso.required })
    .from(member)
    .innerJoin(user, eq(user.id, member.userId))
    .innerJoin(orgSso, and(eq(orgSso.orgId, member.organizationId), eq(orgSso.required, true)))
    .innerJoin(orgSsoDomains, and(eq(orgSsoDomains.orgId, orgSso.orgId), isNotNull(orgSsoDomains.verifiedAt), eq(orgSsoDomains.domain, emailDomain)))
    .where(and(eq(member.userId, userId), sql`not ${isOwnerRow}`));
}

/** For queries of `user`: the domain of their address. */
export const emailDomain = sql<string>`split_part(lower(${schema.user.email}), '@', 2)`;
/** For queries of `member`: a role can be several, with commas between them. */
export const isOwnerRow = sql<boolean>`('owner' = any(string_to_array(replace(${schema.member.role}, ' ', ''), ',')))`;
