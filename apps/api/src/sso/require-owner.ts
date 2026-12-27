/** Single sign-on and the company's directory decide who can open the members' accounts, and who's a member. So they're for the organisation's owners. */
import { schema, type Db } from "@codechatter/db";
import { ForbiddenException, NotFoundException } from "@nestjs/common";
import { and, eq } from "drizzle-orm";

export async function requireOwner(db: Db, orgId: string, userId: string): Promise<void> {
  const { member, organization } = schema;
  const [org] = await db.select({ slug: organization.slug }).from(organization).where(eq(organization.id, orgId)).limit(1);
  if (!org) throw new NotFoundException("That organisation doesn't exist.");
  const [membership] = await db.select({ role: member.role }).from(member).where(and(eq(member.organizationId, orgId), eq(member.userId, userId))).limit(1);
  if (!membership?.role.split(",").includes("owner")) throw new ForbiddenException("Only the organisation's owners can see and change its single sign-on.");
  if (org.slug.startsWith("u-")) throw new ForbiddenException("A personal workspace is just for its owner. Create an organisation to use single sign-on.");
}
