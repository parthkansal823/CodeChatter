import { z } from "zod";

/**
 * Notifications (the inbox) and a room's activity feed. Someone mentioned you in a room's
 * chat, replied on a code comment of yours or started one where you're mentioned, joined a
 * room you own or asked to, left rooms nobody else runs, a room of yours is unused and will be deleted, a pipeline you turned on failed, or your organisation is running out of AI tokens or sandbox hours; unread ones arrive live and, an hour on, in an email digest.
 */
export const NOTIFICATION_TYPES = ["mention", "comment.reply", "comment.new", "room.joined", "room.requested", "room.approved", "room.declined", "room.removed", "room.role", "room.handed", "room.unused", "pipeline.failed", "org.security", "account.new-device", "account.locked", "org.ai-budget", "org.sandbox-hours"] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export type NotificationPayload = {
  /** A few words of what was said (a chat message or a comment). */
  excerpt?: string;
  /** Who it was, when it isn't a person: a flow, or someone's own agent. */
  by?: string;
  /** A code comment's thread, file and line. */
  threadId?: string;
  path?: string;
  line?: number;
  /** The role someone joined with, or asked for. */
  role?: string;
  /** How many rooms you were given, when whoever ran them left the organisation. */
  rooms?: number;
  /** The organisation it's about. For its month of AI tokens or sandbox hours, with how much of the limit is used (80, or 100 when it's all gone). */
  organisation?: string;
  percent?: number;
  /** A security event, in words (security-events.ts): what happened, and which organisation's page has it. */
  event?: string;
  orgId?: string;
  /** The browser someone signed in with. */
  browser?: string;
  /** A pipeline that failed by itself: its name. Why is the excerpt. */
  pipeline?: string;
  /** The first day an unused room may be deleted, as 2026-12-31. */
  date?: string;
};

export type NotificationItem = {
  id: string;
  type: NotificationType;
  actor: { id: string; name: string; image: string | null } | null;
  room: { id: string; name: string } | null;
  payload: NotificationPayload;
  readAt: string | null;
  createdAt: string;
};

export const MarkReadInput = z.union([z.object({ ids: z.array(z.uuid()).min(1).max(200) }), z.object({ all: z.literal(true) })]);
export type MarkReadInput = z.infer<typeof MarkReadInput>;

export const NotificationSettingsInput = z.object({ emailDigest: z.boolean() });
export type NotificationSettings = z.infer<typeof NotificationSettingsInput>;

/**
 * Tell people about a code comment (comments live in a Yjs document the API doesn't read,
 * so the browser that wrote it says who to tell; the API only tells people in the room).
 */
export const CommentNotifyInput = z.object({
  kind: z.enum(["reply", "new"]),
  threadId: z.string().min(1).max(64),
  recipients: z.array(z.string().min(1).max(64)).min(1).max(20),
  path: z.string().min(1).max(1000),
  line: z.number().int().min(1).max(10_000_000),
  excerpt: z.string().trim().min(1).max(280),
});
export type CommentNotifyInput = z.infer<typeof CommentNotifyInput>;

/** What happened in a room lately (newest first): edits by person, commits, checkpoints, joins, the repository's activity. */
export type RoomActivityItem = {
  at: string;
  kind: "edits" | "commit" | "publish" | "pull-request" | "checkpoint" | "joined" | "github" | "settings";
  who: string | null;
  text: string;
};

/** The page a notification is about, or null: these two say you're out of the room, so there's nowhere to go. */
export function notificationPath(item: Pick<NotificationItem, "type" | "room"> & { payload?: NotificationPayload }): `/${string}` | null {
  if (item.type === "org.ai-budget" || item.type === "org.sandbox-hours") return "/settings/usage";
  if (item.type === "org.security") return item.payload?.orgId ? `/settings/security?org=${encodeURIComponent(item.payload.orgId)}` : "/settings/security";
  if (item.type === "account.new-device" || item.type === "account.locked") return "/settings/account";
  if (item.type === "room.handed" && (item.payload?.rooms ?? 1) > 1) return "/dashboard";
  if (!item.room || item.type === "room.declined" || item.type === "room.removed") return null;
  return item.type === "pipeline.failed" ? `/rooms/${item.room.id}?tool=pipelines` : `/rooms/${item.room.id}`;
}

/** A notification in a sentence, for the inbox and the email digest. */
export function notificationText(item: Pick<NotificationItem, "type" | "actor" | "room" | "payload">): string {
  const who = item.payload.by ?? item.actor?.name ?? "Someone";
  const room = item.room?.name ?? "a room";
  const quote = item.payload.excerpt ? `: “${item.payload.excerpt}”` : "";
  const at = item.payload.path ? `${item.payload.path}${item.payload.line ? `:${item.payload.line}` : ""}` : "the code";
  switch (item.type) {
    case "mention":
      return `${who} mentioned you in ${room}${quote}`;
    case "comment.reply":
      return `${who} replied on ${at} in ${room}${quote}`;
    case "comment.new":
      return `${who} mentioned you in a comment on ${at} in ${room}${quote}`;
    case "room.joined":
      return `${who} joined ${room}${item.payload.role ? ` as ${item.payload.role}` : ""}`;
    case "room.requested":
      return `${who} asked to join ${room}`;
    case "room.approved":
      return `${who} let you into ${room}${item.payload.role ? ` as ${item.payload.role}` : ""}`;
    case "room.declined":
      return `${who} declined your request to join ${room}`;
    case "room.removed":
      return `${who} removed you from ${room}`;
    case "room.role":
      return `${who} made you ${item.payload.role ?? "something else"} in ${room}`;
    case "room.handed": {
      const left = `${who} left ${item.payload.organisation ?? "the organisation"}`;
      const many = item.payload.rooms ?? 1;
      return many > 1 ? `${left}. ${many} rooms had nobody else to run them, so they're yours now.` : `${left}. Nobody else ran ${room}, so it's yours now.`;
    }
    case "room.unused": {
      const day = item.payload.date ? new Date(`${item.payload.date}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }) : "two weeks from now";
      return `Nobody has used ${room} for a long time, so it will be deleted after ${day}. Open it to keep it.`;
    }
    case "pipeline.failed":
      return `${item.payload.pipeline ?? "A pipeline"} failed in ${room}${quote}`;
    case "org.security":
      return `${item.payload.organisation ?? "Your organisation"}: ${item.payload.event ?? "Something to look at"}${item.actor ? ` (${item.actor.name})` : ""}${item.room ? `, in ${item.room.name}` : ""}`;
    case "account.new-device":
      return `Your account was signed in to from somewhere new: ${item.payload.browser ?? "a browser we don't know"}. If it wasn't you, sign that device out and change your password.`;
    case "account.locked":
      return "Someone tried too many wrong passwords for your account, so signing in from new browsers was stopped for a while. If it wasn't you, check that your password is one you use nowhere else.";
    case "org.ai-budget": {
      const org = item.payload.organisation ?? "Your organisation";
      return (item.payload.percent ?? 0) >= 100
        ? `${org} has used all of this month's AI tokens, so its AI has stopped. Raise the budget in Policies to turn it back on.`
        : `${org} has used ${item.payload.percent}% of this month's AI tokens. The AI stops at 100%.`;
    }
    case "org.sandbox-hours": {
      const org = item.payload.organisation ?? "Your organisation";
      return (item.payload.percent ?? 0) >= 100
        ? `${org} has used all of this month's sandbox hours, so stopped sandboxes can't start again. Raise the limit in Policies to let them.`
        : `${org} has used ${item.payload.percent}% of this month's sandbox hours. Stopped sandboxes can't start again after 100%.`;
    }
  }
}

/**
 * The people a message mentions: "@" then their name as it's shown (any case), not run
 * into more letters ("@ana" isn't "@anabel"). Names with spaces work ("@Ana Ruiz").
 */
export function mentionedIn<T extends { id: string; name: string }>(text: string, people: readonly T[]): T[] {
  const lower = text.toLowerCase();
  return people.filter(({ name }) => {
    const wanted = `@${name.trim().toLowerCase()}`;
    if (wanted.length < 2) return false;
    for (let at = lower.indexOf(wanted); at !== -1; at = lower.indexOf(wanted, at + 1)) {
      const before = at === 0 ? "" : lower[at - 1]!;
      const after = lower[at + wanted.length] ?? "";
      if (!/[\p{L}\p{N}_]/u.test(before) && !/[\p{L}\p{N}_]/u.test(after)) return true;
    }
    return false;
  });
}
