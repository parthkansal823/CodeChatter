/**
 * Joining and leaving an organisation, however it comes about: by hand, or through single sign-on. Its rooms go with it. Someone who leaves is out of
 * every one of them at once, and someone who comes back has the ones they had.
 */
import { isOwnerRow, schema, type Db } from "@codechatter/db";
import { APIError } from "better-auth/api";
import { and, asc, eq, gt, inArray, ne } from "drizzle-orm";

import { uuidv7 } from "./ids.js";
import { ssoProviderId } from "./sso-ids.js";

export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
const { account, invitation, member, organization, orgLeft, roomMembers, rooms } = schema;

const isOwner = (role: string): boolean => role.split(",").some((one) => one.trim() === "owner");

/** What leaving did, for closing what they had open. */
export type Left = {
  orgId: string;
  userId: string;
  /** The rooms they were in. */
  rooms: string[];
  /** Those that had nobody else to run them, and who does now. */
  handed: { rooms: string[]; to: string } | null;
};

/**
 * Takes someone out of the organisation's rooms. A room keeps an owner, and an interview an interviewer: where that was only them, it goes to the owner
 * who has been in the organisation longest. A candidate's interview is left alone, as candidates come from outside. Hold the organisation's row first.
 */
async function leaveRooms(tx: Tx, orgId: string, userId: string): Promise<Left> {
  const mine = await tx
    .select({ id: rooms.id, role: roomMembers.role, status: roomMembers.status })
    .from(rooms)
    .innerJoin(roomMembers, and(eq(roomMembers.roomId, rooms.id), eq(roomMembers.userId, userId)))
    .where(and(eq(rooms.orgId, orgId), ne(roomMembers.role, "candidate"), ne(roomMembers.status, "removed")))
    .orderBy(asc(rooms.id));
  if (!mine.length) return { orgId, userId, rooms: [], handed: null };
  // Changes to who's in a room take its row first (rooms.repository.ts), so nobody else stops being its owner meanwhile.
  await tx.select({ id: rooms.id }).from(rooms).where(inArray(rooms.id, mine.map((room) => room.id))).orderBy(asc(rooms.id)).for("update");
  const asked = mine.filter((room) => room.status === "pending").map((room) => room.id);
  if (asked.length) await tx.delete(roomMembers).where(and(eq(roomMembers.userId, userId), inArray(roomMembers.roomId, asked), eq(roomMembers.status, "pending")));

  const left = await tx
    .update(roomMembers)
    .set({ status: "removed", leftWithOrg: true, updatedAt: new Date() })
    .where(and(eq(roomMembers.userId, userId), inArray(roomMembers.roomId, mine.map((room) => room.id)), eq(roomMembers.status, "active")))
    .returning({ id: roomMembers.roomId, role: roomMembers.role });
  const ran = left.filter((room) => room.role === "owner" || room.role === "interviewer");
  const others = ran.length
    ? await tx
        .select({ id: roomMembers.roomId, role: roomMembers.role })
        .from(roomMembers)
        .where(and(inArray(roomMembers.roomId, ran.map((room) => room.id)), eq(roomMembers.status, "active"), inArray(roomMembers.role, ["owner", "interviewer"])))
    : [];
  // An owner can do what an interviewer can, not the other way round.
  const alone = ran.filter((room) => !others.some((other) => other.id === room.id && (other.role === "owner" || room.role === "interviewer")));
  const [heir] = alone.length
    ? await tx
        .select({ userId: member.userId })
        .from(member)
        .where(and(eq(member.organizationId, orgId), ne(member.userId, userId), isOwnerRow))
        .orderBy(asc(member.createdAt), asc(member.id))
        .limit(1)
    : [];
  if (heir) {
    for (const room of alone) {
      const now = { role: room.role, status: "active" as const, leftWithOrg: false, updatedAt: new Date() };
      await tx.insert(roomMembers).values({ roomId: room.id, userId: heir.userId, ...now }).onConflictDoUpdate({ target: [roomMembers.roomId, roomMembers.userId], set: now });
    }
  }
  return { orgId, userId, rooms: left.map((room) => room.id).sort(), handed: heir ? { rooms: alone.map((room) => room.id).sort(), to: heir.userId } : null };
}

/** What goes with someone's membership, once that's gone. They come in as themselves again only if the organisation lets them in as someone new, and not by themselves. */
export async function afterLeaving(tx: Tx, orgId: string, userId: string): Promise<Left> {
  await tx.delete(account).where(and(eq(account.userId, userId), eq(account.providerId, ssoProviderId(orgId))));
  await tx.insert(orgLeft).values({ orgId, userId }).onConflictDoUpdate({ target: [orgLeft.orgId, orgLeft.userId], set: { leftAt: new Date() } });
  return leaveRooms(tx, orgId, userId);
}

/** Back in the rooms they were in when they left the organisation, as what they were. Not those an owner had taken them out of. */
export async function returnToRooms(tx: Tx, orgId: string, userId: string): Promise<void> {
  await tx
    .update(roomMembers)
    .set({ status: "active", leftWithOrg: false, updatedAt: new Date() })
    .where(
      and(
        eq(roomMembers.userId, userId),
        eq(roomMembers.leftWithOrg, true),
        eq(roomMembers.status, "removed"),
        inArray(roomMembers.roomId, tx.select({ id: rooms.id }).from(rooms).where(eq(rooms.orgId, orgId))),
      ),
    );
}

/** Makes the person a member, with the role they were invited with if they were. False when they already were one. */
export async function joinOrganisation(tx: Tx, orgId: string, person: { id: string; email: string }): Promise<boolean> {
  const [org] = await tx.select({ id: organization.id }).from(organization).where(eq(organization.id, orgId)).for("update");
  if (!org) throw new APIError("FORBIDDEN", { code: "ORGANISATION_GONE", message: "That organisation no longer exists." });
  const [already] = await tx.select({ id: member.id }).from(member).where(and(eq(member.organizationId, orgId), eq(member.userId, person.id))).limit(1);
  if (already) return false;
  const invited = await tx
    .select()
    .from(invitation)
    .where(and(eq(invitation.organizationId, orgId), eq(invitation.email, person.email.toLowerCase()), eq(invitation.status, "pending"), gt(invitation.expiresAt, new Date())));
  let role = invited[0]?.role || "member";
  if (isOwner(role)) {
    // As when it's accepted by hand: only while whoever sent it is still an owner.
    const [inviter] = await tx.select({ role: member.role }).from(member).where(and(eq(member.organizationId, orgId), eq(member.userId, invited[0]!.inviterId))).limit(1);
    if (!inviter || !isOwner(inviter.role)) role = "member";
  }
  if (invited.length) await tx.update(invitation).set({ status: "accepted" }).where(inArray(invitation.id, invited.map((one) => one.id)));
  await tx.insert(member).values({ id: uuidv7(), organizationId: orgId, userId: person.id, role, createdAt: new Date() });
  await returnToRooms(tx, orgId, person.id);
  return true;
}

/** Whether the organisation's directory has taken this person out (scim.ts), and hasn't put them back. */
export async function takenOutByDirectory(db: Db, orgId: string, userId: string): Promise<boolean> {
  const { scimIdentityTombstone, scimUser } = schema;
  const known = await db.select({ active: scimUser.active }).from(scimUser).where(and(eq(scimUser.provisioningDomainId, orgId), eq(scimUser.userId, userId)));
  if (known.length) return !known.some((one) => one.active);
  const [gone] = await db.select({ id: scimIdentityTombstone.id }).from(scimIdentityTombstone).where(and(eq(scimIdentityTombstone.provisioningDomainId, orgId), eq(scimIdentityTombstone.userId, userId))).limit(1);
  return Boolean(gone);
}
