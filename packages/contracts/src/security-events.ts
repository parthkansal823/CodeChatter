/**
 * Which of an organisation's audit events a security team watches, how much each matters, and what to do about it: the Security page, the alerts
 * its owners and admins get, and what's sent on to a company's own tools all go by this one list. docs/security-events.md is the same for people.
 */
import { z } from "zod";

import { AuditEventItem } from "./audit.js";
import type { OrgPolicy } from "./org-policy.js";

/** `high`: look now, someone is told at once. `medium`: worth a look, in the inbox. `low`: kept, for when something is looked into. */
export const SECURITY_LEVELS = ["high", "medium", "low"] as const;
export type SecurityLevel = (typeof SECURITY_LEVELS)[number];

type Data = Record<string, unknown>;
type Rule = {
  level: SecurityLevel | ((data: Data) => SecurityLevel | null);
  /** What happened, for a headline. `{who}` is the person it's about. */
  title: string | ((data: Data) => string);
  /** What to do about it. */
  next: string;
};

const manages = (role: unknown) => typeof role === "string" && role.split(",").some((one) => ["owner", "admin"].includes(one.trim()));
/** About an owner's or admin's account, which opens more. */
const byRank = (manager: SecurityLevel, other: SecurityLevel) => (data: Data) => (data.manages === true ? manager : other);

/** Policies as they are when they let more through. */
const LOOSE: Record<string, unknown> = { requireTwoFactor: false, publicRooms: true, guests: true, internet: true, ai: true, aiEdits: true };
const loosened = (data: Data) => Object.entries(LOOSE).some(([key, loose]) => key in data && data[key] === loose);

const OUT_WITH_KEYS: Rule = {
  level: (data) => (Array.isArray(data.secretsAllowed) && data.secretsAllowed.length > 0 ? "high" : null),
  title: "Something that looks like a key was sent to GitHub",
  next: "If it's a real key, make a new one where it's from and turn the old one off. Taking it out of the code isn't enough: git keeps every version.",
};
const TAKEN_OUT: Rule = { level: "low", title: "Data was downloaded from a room's database", next: "Nothing, unless this person had no reason to." };

const RULES: Record<string, Rule> = {
  "account.locked": {
    level: byRank("high", "medium"),
    title: "Too many wrong passwords for an account",
    next: "Ask them if it was them. If not, nobody got in this way, but they should have a password they use nowhere else, and two-factor sign-in.",
  },
  "account.new-device": {
    level: byRank("medium", "low"),
    title: "Signed in from somewhere new",
    next: "Ask them if it was them. If not, they should sign that device out in Settings → Account security, and change their password.",
  },
  "account.two-factor-off": {
    level: byRank("high", "medium"),
    title: "Turned off two-factor sign-in",
    next: "Ask them why. You can require it for everyone in Policies.",
  },
  "account.password": { level: "low", title: "Changed their password", next: "Nothing, unless they say it wasn't them." },
  "account.ban": { level: "medium", title: "An account was banned from this server", next: "Whoever runs the server did this. Ask them why, and whether to take the person out of the organisation." },
  "agent.connect": {
    level: (data) => (data.access === "run" ? "medium" : "low"),
    title: (data) => (data.access === "run" ? "Connected an agent that may run commands" : "Connected an agent"),
    next: "Check that you know which agent it is. It can do what its person can, in the rooms they chose.",
  },
  "org.invite": {
    level: (data) => (manages(data.role) ? "medium" : "low"),
    title: (data) => (manages(data.role) ? "Invited someone to run the organisation" : "Invited someone to the organisation"),
    next: "Check the address. An invitation can be taken back in Members until it's accepted.",
  },
  "org.member.accept": { level: (data) => (manages(data.role) ? "medium" : "low"), title: "Joined by an invitation", next: "Check that you were expecting them." },
  "org.member.join": { level: "low", title: "Joined with an address at the company's domain", next: "Check that you were expecting them." },
  "org.member.role": {
    level: (data) => (manages(data.role) ? "medium" : "low"),
    title: (data) => (manages(data.role) ? "Someone was made an owner or admin" : "Someone's role was changed"),
    next: "Check that this was meant. Owners and admins can change the organisation's rules and see its records.",
  },
  "org.member.remove": { level: "low", title: "Someone was removed from the organisation", next: "Nothing: they're out of its rooms already." },
  "org.member.leave": { level: "low", title: "Someone left the organisation", next: "Nothing: they're out of its rooms already." },
  "org.policy": {
    level: (data) => (loosened(data) ? "medium" : "low"),
    title: (data) => (loosened(data) ? "A policy was loosened" : "A policy was changed"),
    next: "Check that this was meant, in Policies.",
  },
  "org.sso": {
    // Disconnected altogether, or a domain that's someone else's now.
    level: (data) => ("domainLost" in data || data.issuer === null ? "high" : "medium"),
    title: (data) => ("domainLost" in data ? "Another organisation proved that it has one of your domains" : "Single sign-on was changed"),
    next: "Check it in Single sign-on: it decides who can sign in as your people.",
  },
  "org.sso.connect": { level: "low", title: "Connected their account to single sign-on", next: "Nothing, unless they say it wasn't them." },
  "org.scim": { level: "medium", title: "The connection to the company directory was changed", next: "Check it in Single sign-on: whoever has its token can add people and take them out." },
  "org.scim.add": { level: "low", title: "The company directory added someone", next: "Nothing: it follows your directory." },
  "org.scim.remove": { level: "low", title: "The company directory took someone out", next: "Nothing: it follows your directory." },
  "org.scim.role": { level: (data) => (manages(data.role) ? "medium" : "low"), title: "The company directory changed someone's role", next: "Check the group in your directory if you didn't expect it." },
  "org.ai": { level: "medium", title: "The AI account was changed", next: "Check it in AI account: rooms' code goes to that provider from now on." },
  "org.webhook": { level: "medium", title: "Webhooks were changed", next: "Check the address in Webhooks: it hears what happens in the organisation." },
  "org.export": { level: "high", title: "Everything in the organisation was downloaded", next: "Ask whoever did it. The zip has every room's files, chat and members." },
  "org.audit.export": { level: "low", title: "The audit log was downloaded", next: "Nothing, unless this person had no reason to." },
  "room.create": { level: (data) => (data.visibility === "public" ? "low" : null), title: "A public room was made", next: "Anyone can look at a public room. Policies can rule them out." },
  "room.update": {
    level: (data) => (data.visibility === "public" ? "medium" : null),
    title: "A room was made public",
    next: "Anyone can look at it now. If it wasn't meant to be, make it private again from the room's Share menu.",
  },
  "room.member.role": { level: (data) => (data.role === "owner" ? "low" : null), title: "Someone was made an owner of a room", next: "Nothing, unless you didn't expect it." },
  "page.publish": { level: "medium", title: "A page was published to the web", next: "Anyone with its link can read it. The page's own Publish menu takes it back." },
  "mock.on": { level: "medium", title: "An API mock server was turned on", next: "Anyone with its address gets the room's saved example responses. API Studio's Mock server turns it off." },
  "secret.shared": {
    level: "high",
    title: "A key or password was written in a room's chat",
    next: "Make a new one where it's from, turn the old one off, and delete the message.",
  },
  "ai.steered": {
    level: "medium",
    title: "The AI read text that tells an AI what to do",
    next: "Look at the place, and at who wrote it. The AI is told not to follow it, and the agent asks before each step. An agent in an automation has nobody to ask, but can be set to stop.",
  },
  "repo.commit": OUT_WITH_KEYS,
  "repo.publish": OUT_WITH_KEYS,
  "repo.gist": OUT_WITH_KEYS,
  "automation.internet.save": { level: "medium", title: "Which services a room's automations reach was changed", next: "Check that the room needs them." },
  "sandbox.android.accept": { level: "low", title: "Google's Android SDK licence was accepted for a room", next: "Nothing, if whoever accepted it may do that for your organisation." },
  "sandbox.android.link": { level: "low", title: "A link to a room's Android app was made", next: "Anyone who has it can download the app, for 15 minutes." },
  "sandbox.installs.allow": { level: "low", title: "A room was let reach package registries", next: "Nothing: it closes by itself within an hour." },
  "database.dump": TAKEN_OUT,
  "database.export": TAKEN_OUT,
  "duckdb.dump": TAKEN_OUT,
  "duckdb.export": TAKEN_OUT,
  "sqlite.dump": TAKEN_OUT,
  "sqlite.export": TAKEN_OUT,
  "interview.recording.view": { level: "low", title: "An interview's recording was watched", next: "Nothing, unless this person had no reason to." },
  "checkpoint.delete": { level: "low", title: "A checkpoint was deleted", next: "Nothing, unless you need it: a deleted checkpoint is gone." },
};

/** Every action on the list, for documents and tests. */
export const SECURITY_ACTIONS = Object.keys(RULES);

/** Whether this event matters to a security team, and how much; null when it's only for the audit log. */
export function securityLevel(action: string, data: Data | null | undefined): SecurityLevel | null {
  const rule = Object.hasOwn(RULES, action) ? RULES[action]! : null;
  return !rule ? null : typeof rule.level === "function" ? rule.level(data ?? {}) : rule.level;
}

/** Someone looked at events, or put them back on the list: on record too, as a dismissed alarm is worth knowing about. `data.events` has their ids. */
export const SECURITY_HANDLED = "security.handled";
export const SECURITY_REOPENED = "security.reopened";

/** What it's called, and what to do about it. */
export function securityWords(action: string, data: Data | null | undefined): { title: string; next: string } {
  const rule = Object.hasOwn(RULES, action) ? RULES[action]! : null;
  if (!rule) return { title: action, next: "" };
  return { title: typeof rule.title === "function" ? rule.title(data ?? {}) : rule.title, next: rule.next };
}

/** The organisation's settings that a careful company would look at, and whether each is as it should be. */
export const SECURITY_CHECKS = ["two-factor", "owners", "public-rooms", "guests", "sso", "kept", "sent-on"] as const;
export type SecurityCheck = { id: (typeof SECURITY_CHECKS)[number]; ok: boolean; /** How many people, rooms or days it's about. */ count: number };

/** The audit log should go back at least this far: someone who got in is often found months later. */
export const KEEP_AUDIT_DAYS = 365;

export function securityChecks(facts: { policy: OrgPolicy; withoutTwoFactor: number; owners: number; publicRooms: number; guests: number; sso: boolean; /** Webhooks that get security events, and whether the last one didn't arrive. */ sentOn: { hooks: number; failing: boolean } }): SecurityCheck[] {
  const { policy } = facts;
  return [
    { id: "two-factor", ok: policy.requireTwoFactor || facts.withoutTwoFactor === 0, count: facts.withoutTwoFactor },
    { id: "owners", ok: facts.owners > 1, count: facts.owners },
    { id: "public-rooms", ok: !policy.publicRooms || facts.publicRooms === 0, count: facts.publicRooms },
    { id: "guests", ok: !policy.guests || facts.guests === 0, count: facts.guests },
    { id: "sso", ok: facts.sso, count: facts.sso ? 1 : 0 },
    { id: "kept", ok: policy.auditDays === null || policy.auditDays >= KEEP_AUDIT_DAYS, count: policy.auditDays ?? 0 },
    { id: "sent-on", ok: facts.sentOn.hooks > 0 && !facts.sentOn.failing, count: facts.sentOn.hooks },
  ];
}

/** What collab noticed in a room's live documents, on its way to the audit log: a Valkey list the API takes from. */
export const ROOM_AUDIT_QUEUE = "audit:rooms";
const inRoom = z.object({ room: z.string().min(1).max(32), by: z.string().min(1).max(64) });
export const RoomAudit = z.discriminatedUnion("action", [
  inRoom.extend({ action: z.enum(["page.publish", "page.unpublish"]), data: z.object({ page: z.string().max(64), title: z.string().max(200) }) }),
  inRoom.extend({ action: z.enum(["mock.on", "mock.off"]), data: z.object({ examples: z.number().int().min(0) }) }),
]);
export type RoomAudit = z.infer<typeof RoomAudit>;

export const SecurityEventItem = AuditEventItem.extend({
  level: z.enum(SECURITY_LEVELS),
  /** Who it's about, when that isn't who did it. */
  about: z.object({ id: z.string(), name: z.string() }).nullable(),
  handled: z.object({ by: z.object({ id: z.string(), name: z.string() }).nullable(), at: z.iso.datetime({ offset: true }), note: z.string().nullable() }).nullable(),
});
export type SecurityEventItem = z.infer<typeof SecurityEventItem>;

export type SecurityOverview = {
  /** Nobody has looked at these yet: high and medium. */
  open: Record<"high" | "medium", number>;
  /** All events of the last 30 days. */
  lately: Record<SecurityLevel, number>;
  checks: SecurityCheck[];
};

export const SecurityEventsQuery = z.strictObject({
  show: z.enum(["open", "all"]).default("open"),
  level: z.enum(SECURITY_LEVELS).optional(),
  before: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type SecurityEventsQuery = z.infer<typeof SecurityEventsQuery>;
export type SecurityEventsPage = { items: SecurityEventItem[]; next: string | null };

/** "I've looked at these", with what came of it if there's anything to say; or, with `open`, back on the list. */
export const HandleSecurityEvents = z.strictObject({
  ids: z.array(z.uuid()).min(1).max(100),
  note: z.string().trim().max(500).optional(),
  open: z.boolean().default(false),
});
export type HandleSecurityEvents = z.infer<typeof HandleSecurityEvents>;
