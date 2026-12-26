/** A person's own data: what deleting their account takes with it, what has to be settled first, and what they send to do it. */
import { z } from "zod";

/** Something that would be left with nobody in charge: another owner is needed first. */
export type DeletionBlocker = { kind: "room" | "organisation" | "admin"; id: string; name: string };
type Named = { id: string; name: string };

export type AccountDeletionPlan = {
  blockers: DeletionBlocker[];
  /** Rooms nobody else is in, and those of organisations that go: their files, databases and history go too. */
  rooms: Named[];
  /** Organisations with nobody else in them (never the personal one, which always goes). */
  organisations: Named[];
  /** Rooms in the person's own workspace that others own too, which move to one of those owners. */
  moves: Array<Named & { to: string }>;
};

export type AccountDeletionView = AccountDeletionPlan & {
  /** Without a password, a sign-in from the last few minutes stands in for it. */
  confirmWith: "password" | "recent-sign-in";
  recentSignIn: boolean;
};

export const DeleteAccountInput = z.object({
  /** Typed out, so nobody deletes an account with one stray click. */
  email: z.string().trim().max(320),
  password: z.string().max(256).optional(),
});
export type DeleteAccountInput = z.infer<typeof DeleteAccountInput>;

export type DeletionFacts = {
  userId: string;
  instanceAdmin: boolean;
  /** Every organisation they're in. */
  organisations: Array<Named & { personal: boolean; owner: boolean; others: Array<{ owner: boolean }> }>;
  /** Every room they're an active member of, and every room of the organisations above. */
  rooms: Array<Named & { organisationId: string; interview: boolean; role: string | null; others: Array<{ userId: string; owner: boolean }> }>;
};

export function planDeletion(facts: DeletionFacts): AccountDeletionPlan {
  const plan: AccountDeletionPlan = { blockers: [], rooms: [], organisations: [], moves: [] };
  if (facts.instanceAdmin) plan.blockers.push({ kind: "admin", id: facts.userId, name: "" });
  const going = new Set<string>();
  for (const { id, name, personal, owner, others } of facts.organisations) {
    if (personal || others.length === 0) going.add(id);
    if (!personal && others.length === 0) plan.organisations.push({ id, name });
    if (!personal && owner && others.length > 0 && !others.some((other) => other.owner)) plan.blockers.push({ kind: "organisation", id, name });
  }
  for (const { id, name, organisationId, interview, role, others } of facts.rooms) {
    const heir = others.find((other) => other.owner);
    if (interview) {
      // An organisation's interviews are its own records, whoever ran them.
      if (going.has(organisationId)) plan.rooms.push({ id, name });
    } else if (others.length === 0) {
      if (role || going.has(organisationId)) plan.rooms.push({ id, name });
    } else if (!heir) {
      if (role === "owner" || going.has(organisationId)) plan.blockers.push({ kind: "room", id, name });
    } else if (going.has(organisationId)) plan.moves.push({ id, name, to: heir.userId });
  }
  return plan;
}
