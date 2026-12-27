/** Everyone's own workspace, made with their account. */
import { schema, type Db } from "@codechatter/db";
import { eq } from "drizzle-orm";

import { uuidv7 } from "./ids.js";

/** Every user owns exactly one personal organization; rooms always have an org. */
export async function ensurePersonalOrg(db: Db, user: { id: string; name: string }): Promise<string> {
  const slug = `u-${user.id}`;
  const find = async () => (await db.query.organization.findFirst({ where: eq(schema.organization.slug, slug) }))?.id;
  const existing = await find();
  if (existing) return existing;
  const orgId = uuidv7();
  const made = await db.transaction(async (tx) => {
    const added = await tx
      .insert(schema.organization)
      .values({
        id: orgId,
        name: `${user.name || "My"} workspace`,
        slug,
        createdAt: new Date(),
        metadata: JSON.stringify({ personal: true }),
      })
      .onConflictDoNothing()
      .returning({ id: schema.organization.id });
    if (!added.length) return false;
    await tx.insert(schema.member).values({ id: uuidv7(), organizationId: orgId, userId: user.id, role: "owner", createdAt: new Date() });
    return true;
  });
  // Another request made it first, and waiting for it is what the insert did.
  const theirs = made ? orgId : await find();
  if (!theirs) throw new Error("The personal workspace was deleted while it was being made.");
  return theirs;
}
