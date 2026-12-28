/**
 * An organisation's rules for its rooms, set by its owners and admins (Settings, Policies). The API (RoomsService) and collab (extensions/access.ts)
 * both decide with `policyRefusal`, so a rule holds for pages, sockets and live documents alike.
 */
import { z } from "zod";

/** Saved whole: every rule is sent, so none goes back to its default by being left out. */
export const OrgPolicy = z.strictObject({
  /** Everyone who opens one of its rooms has two-factor sign-in on. */
  requireTwoFactor: z.boolean(),
  /** Rooms may be public: listed in Explore, and open to anyone signed in. */
  publicRooms: z.boolean(),
  /** People outside the organisation may open its rooms. */
  guests: z.boolean(),
  /** The AI may be used in its rooms: the panel, suggestions, and calls from code and automations. */
  ai: z.boolean(),
  /** People may let the AI's agent change files without asking them each time. */
  aiEdits: z.boolean(),
  /** Its rooms may be let out to the internet: package installs, and the services automations use. */
  internet: z.boolean(),
  /** The most tokens its rooms may use with the AI in a calendar month (UTC), or null for no limit. */
  aiMonthlyTokens: z.number().int().min(1_000, "Set at least 1,000 tokens, or turn the AI off.").max(1_000_000_000_000).nullable(),
  /** The most hours its rooms' sandboxes may be up in a calendar month (UTC), added together, or null for no limit. */
  sandboxMonthlyHours: z.number().int().min(1, "Set at least 1 hour of sandboxes, or leave it empty for no limit.").max(10_000_000).nullable(),
  /** Days its rooms' chat is kept, or null to keep it. */
  chatDays: z.number().int().min(7, "Keep chat for at least 7 days.").max(3_650).nullable(),
  /** Days its audit log is kept, or null to keep it. */
  auditDays: z.number().int().min(30, "Keep the audit log for at least 30 days.").max(3_650).nullable(),
  /** Days a room may go unused before it's deleted, or null to keep them all. Its owners are told UNUSED_ROOM_NOTICE_DAYS before. */
  unusedRoomDays: z.number().int().min(60, "Keep unused rooms for at least 60 days.").max(3_650).nullable(),
});
export type OrgPolicy = z.infer<typeof OrgPolicy>;

/** What an organisation that hasn't set anything has. */
export const DEFAULT_ORG_POLICY: OrgPolicy = { requireTwoFactor: false, publicRooms: true, guests: true, ai: true, aiEdits: true, internet: true, aiMonthlyTokens: null, sandboxMonthlyHours: null, chatDays: null, auditDays: null, unusedRoomDays: null };

/** What the page offers for how long things are kept; the API takes any number of days in the rules' range. */
export const RETENTION_CHOICES = [30, 90, 180, 365, 730, 2_555] as const;

/** The same for unused rooms. */
export const UNUSED_ROOM_CHOICES = [90, 180, 365, 730] as const;
/** How long before a room is deleted as unused its owners are told. */
export const UNUSED_ROOM_NOTICE_DAYS = 14;

/** GET orgs/:orgId/policy. */
export type OrgPolicyView = { policy: OrgPolicy; updatedBy: string | null; updatedAt: string | null; effect: OrgPolicyEffect };

/** Who and what the rules touch as things stand, for the page to say before anything is turned on. */
export type OrgPolicyEffect = {
  /** Members without two-factor sign-in. */
  membersWithoutTwoFactor: number;
  publicRooms: number;
  /** People in its rooms (interviews aside) who aren't in the organisation. */
  guests: number;
  /** Rooms nobody has used for each of UNUSED_ROOM_CHOICES. */
  unusedRooms: Record<string, number>;
};

/** A stored policy as it applies: rules added since it was saved take their defaults, and ones that no longer exist are ignored. */
export function readOrgPolicy(stored: unknown): OrgPolicy {
  const kept = typeof stored === "object" && stored !== null ? (stored as Record<string, unknown>) : {};
  const policy: Record<string, unknown> = { ...DEFAULT_ORG_POLICY };
  for (const [key, rule] of Object.entries(OrgPolicy.shape)) {
    const read = rule.safeParse(kept[key]);
    if (read.success) policy[key] = read.data;
  }
  return policy as OrgPolicy;
}

/** Whether a room's pages can be read by anyone with their link, or why they can't. */
export type PublicPages = "allowed" | "interview" | "demo" | "organisation";
export function publicPages(policy: OrgPolicy, room: { kind: "workspace" | "interview"; guest: boolean }): PublicPages {
  // It's about one person, who hasn't agreed to that.
  if (room.kind === "interview") return "interview";
  // Nobody knows who made it, and what it says would be on this site.
  if (room.guest) return "demo";
  return policy.publicRooms && policy.guests ? "allowed" : "organisation";
}

/** Whether who's asking makes any difference: when not, nobody needs looking up. */
export const policyNeedsPerson = (policy: OrgPolicy): boolean => policy.requireTwoFactor || !policy.guests;

/** The codes a refusal carries, for a page to offer the way past it. */
export type PolicyRefusal = { code: "policy.guests" | "policy.two-factor"; message: string };

/** Why this person may not open a room of an organisation with this policy, or null when they may. */
export function policyRefusal(policy: OrgPolicy, person: { orgMember: boolean; twoFactor: boolean }, roomKind: "workspace" | "interview"): PolicyRefusal | null {
  // A candidate comes from outside by nature, and is let in by their interview.
  if (roomKind === "interview" && !person.orgMember) return null;
  if (!policy.guests && !person.orgMember) return { code: "policy.guests", message: "This room's organisation only lets its own members in." };
  if (policy.requireTwoFactor && !person.twoFactor) return { code: "policy.two-factor", message: "This room's organisation needs two-factor sign-in. Turn it on for your account, then open the room again." };
  return null;
}

export const AI_OFF_BY_POLICY = "This room's organisation has the AI turned off.";
export const AI_BUDGET_SPENT = "This room's organisation has used its AI tokens for the month.";
/** Short, as a socket's reason for closing has to fit in 123 bytes. */
export const SANDBOX_HOURS_SPENT = "This organisation's sandbox hours for the month are used up. Its owners and admins can raise the limit.";
export const INTERNET_OFF_BY_POLICY = "This room's organisation doesn't let its rooms reach the internet.";
export const PUBLIC_OFF_BY_POLICY = "This organisation doesn't allow public rooms.";
