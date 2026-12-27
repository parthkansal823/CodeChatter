/** What the API and collab each look up to apply an organisation's rules (contracts/org-policy.ts decides with it). */
import { and, eq, sql } from "drizzle-orm";

import type { Db } from "./client.js";
import { ssoHolds } from "./org-sso.js";
import * as schema from "./schema/index.js";

/** The organisation's policy as stored, or null when it has never set one. */
export async function storedOrgPolicy(db: Db, orgId: string): Promise<Record<string, unknown> | null> {
  const [row] = await db.select({ policy: schema.orgPolicies.policy }).from(schema.orgPolicies).where(eq(schema.orgPolicies.orgId, orgId)).limit(1);
  return row?.policy ?? null;
}

/** What the rules ask about a person. */
export async function orgPersonFacts(db: Db, orgId: string, userId: string): Promise<{ orgMember: boolean; twoFactor: boolean }> {
  const [row] = await db
    .select({
      twoFactor: schema.user.twoFactorEnabled,
      orgMember: sql<boolean>`exists (select 1 from ${schema.member} m where ${and(sql`m.organization_id = ${orgId}`, sql`m.user_id = ${userId}`)})`,
    })
    .from(schema.user)
    .where(eq(schema.user.id, userId))
    .limit(1);
  // Someone who can only come in through this organisation's own provider is asked for a second step there, or not, as it decides. They may have no password here
  // to turn on two-factor sign-in with.
  const twoFactor = row?.twoFactor === true || (await ssoHolds(db, userId)).some((held) => held.orgId === orgId);
  return { orgMember: row?.orgMember === true, twoFactor };
}
