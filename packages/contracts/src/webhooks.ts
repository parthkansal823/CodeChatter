/** Shared outgoing-webhook validation and public results keep secrets out of lists and delivery logs. */
import { z } from "zod";

import type { SecurityLevel } from "./security-events.js";

/** `security` is everything on the Security page (security-events.ts), and what someone does about it there. */
export const WEBHOOK_EVENTS = [
  "*", "security", "room.create", "room.delete", "room.update", "repo.commit",
  "repo.publish", "repo.pull-request", "sandbox.image", "sandbox.size", "checkpoint.delete",
  "org.policy", "org.ai", "org.ai-budget", "org.sandbox-hours", "org.export", "account.delete",
] as const;

/** What's sent: CodeChatter's own JSON, or OCSF, which security tools read without being taught it. */
export const WEBHOOK_FORMATS = ["codechatter", "ocsf"] as const;
export type WebhookFormat = (typeof WEBHOOK_FORMATS)[number];

/** OCSF has a shape for security events; a room being made isn't one. */
export const fitsFormat = (format: string, events: readonly string[]) => format !== "ocsf" || (events.length === 1 && events[0] === "security");
export const FORMAT_MISFIT = "OCSF is for security events alone. Choose only those, or CodeChatter's own format.";

const OURS = /^(?:x-codechatter-.*|host|user-agent|content-(?:type|length|encoding)|transfer-encoding|connection|keep-alive|expect|te|trailer|upgrade)$/i;
/** What the receiver signs us in with, when it wants a header of its own (`Authorization`, `DD-API-KEY`). Sealed, and never shown again. */
export const WebhookHeader = z.strictObject({
  name: z.string().trim().min(1, "Give the header's name.").max(64).regex(/^[A-Za-z0-9-]+$/, "A header's name has letters, numbers and hyphens.")
    .refine((name) => !OURS.test(name), "CodeChatter sets that header itself. Choose another."),
  value: z.string().trim().min(1, "Give the header's value.").max(2048).regex(/^[\x20-\x7e]+$/, "A header's value is one line of plain letters, numbers and signs."),
});
export type WebhookHeader = z.infer<typeof WebhookHeader>;

const url = z.string().trim().min(1).max(2048).pipe(z.url()).refine((raw) => {
  const parsed = new URL(raw);
  return ["http:", "https:"].includes(parsed.protocol) && !parsed.username && !parsed.password && !parsed.hash;
}, "Use an http or https URL without credentials or a fragment.");

const fields = {
  url,
  events: z.array(z.enum(WEBHOOK_EVENTS)).min(1).max(50)
    .refine((events) => new Set(events).size === events.length, "Choose each event once.")
    .refine((events) => !events.includes("*") || events.length === 1, "Everything already includes every event."),
  description: z.string().trim().max(500),
  active: z.boolean(),
  format: z.enum(WEBHOOK_FORMATS),
  header: WebhookHeader.nullable(),
};

export const WebhookInput = z.strictObject({
  ...fields,
  description: fields.description.default(""),
  active: fields.active.default(true),
  format: fields.format.default("codechatter"),
  header: fields.header.default(null),
}).refine((input) => fitsFormat(input.format, input.events), { path: ["format"], message: FORMAT_MISFIT });
export type WebhookInput = z.infer<typeof WebhookInput>;

// Zod 4 also applies defaults inside optional fields. Patch fields must have
// none, otherwise pausing an endpoint would silently clear its description.
// Without `header` the one it has stays; null takes it away.
export const WebhookPatch = z.strictObject(fields).partial()
  .refine((input) => Object.values(input).some((value) => value !== undefined), "Include a field to update.");
export type WebhookPatch = z.infer<typeof WebhookPatch>;

export type WebhookPayload = {
  /** Stable event ID, shared by subscriptions and preserved across retries. */
  id: string;
  event: string;
  createdAt: string;
  org: { id: string };
  actor: { id: string; name: string } | null;
  target: { type: string; id: string } | null;
  data: Record<string, unknown>;
  /** For webhooks that chose security events. */
  security?: WebhookSecurity;
};

export type WebhookSecurity = {
  level: SecurityLevel;
  /** What happened, and what to do about it. */
  title: string;
  next: string;
  /** Where it was done from. */
  ip: string | null;
  browser: string | null;
};

export type WebhookAttempt = {
  attempt: number;
  at: string;
  statusCode: number | null;
  error: string | null;
  response: string | null;
  durationMs: number;
};

export type WebhookDeliveryStatus = "pending" | "delivered" | "failed";

export type WebhookItem = {
  id: string;
  orgId: string;
  url: string;
  events: string[];
  active: boolean;
  description: string;
  format: WebhookFormat;
  /** Its value is never sent back. */
  headerName: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
  lastDelivery: { status: WebhookDeliveryStatus; lastStatusCode: number | null; createdAt: string } | null;
};

export type WebhookDelivery = {
  id: string;
  webhookId: string;
  event: string;
  /** As it was sent: a WebhookPayload, or a finding in OCSF. */
  payload: Record<string, unknown>;
  status: WebhookDeliveryStatus;
  attempts: number;
  /** True only while a worker's current delivery lease is live; lease identifiers stay private. */
  inFlight: boolean;
  nextAttemptAt: string | null;
  lastStatusCode: number | null;
  lastError: string | null;
  lastResponse: string | null;
  attemptLog: WebhookAttempt[];
  createdAt: string;
  deliveredAt: string | null;
};

export type WebhookDeliveryPage = { items: WebhookDelivery[]; next: string | null };
