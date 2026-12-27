/** Everyone's own workspace, made with their account. */
import { schema, type Db } from "@codechatter/db";
import { eq } from "drizzle-orm";

import { uuidv7 } from "./ids.js";

/** Every user owns exactly one personal organization; rooms always have an org. */
export async function ensurePersonalOrg(db: Db, user: { id: string; name: string }): Promise<string> {
  const slug = `u-${user.id}`;
  const existing = await db.query.organization.findFirst({ where: eq(schema.organization.slug, slug) });
  if (existing) return existing.id;
  const orgId = uuidv7();
  await db.transaction(async (tx) => {
    await tx
      .insert(schema.organization)
      .values({
        id: orgId,
        name: `${user.name || "My"} workspace`,
        slug,
        createdAt: new Date(),
        metadata: JSON.stringify({ personal: true }),
      })
      .onConflictDoNothing();
    await tx
      .insert(schema.member)
      .values({ id: uuidv7(), organizationId: orgId, userId: user.id, role: "owner", createdAt: new Date() })
      .onConflictDoNothing();
  });
  return orgId;
}
