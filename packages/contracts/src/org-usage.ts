/** What an organisation's rooms have used (Settings, Usage): runs, tests, the AI and how long sandboxes were up, by UTC day, room and person. Counts only: never what was run or asked. */
import { z } from "zod";

import { RoomCode } from "./rooms.js";

export const USAGE_PERIODS = [7, 30, 90] as const;
export const OrgUsageQuery = z.strictObject({
  days: z.coerce.number().pipe(z.literal(USAGE_PERIODS)).default(30),
});
export type OrgUsageQuery = z.infer<typeof OrgUsageQuery>;

export type UsageCounts = {
  /** Runs of a file, and of its tests. */
  runs: number;
  runSeconds: number;
  /** Requests to the model: people's, and those from code and automations. */
  aiRequests: number;
  aiTokens: number;
};
/** A sandbox belongs to its room, not to a person: how long it was up, whoever was in it. */
export type RoomUsageCounts = UsageCounts & { sandboxSeconds: number };
export type OrgUsageDay = RoomUsageCounts & { day: string; people: number };
export type OrgUsage = {
  /** Every day of the period, oldest first, quiet ones too. */
  days: OrgUsageDay[];
  totals: RoomUsageCounts & { people: number; rooms: number };
  /** The most used, by AI tokens then runs. `name` is null once a room or an account is gone; `id` is null for what no person did (code and automations). */
  rooms: Array<RoomUsageCounts & { id: string; name: string | null }>;
  people: Array<UsageCounts & { id: string | null; name: string | null }>;
  /** Some of the tokens are our estimate, as not every model says what it used. */
  estimated: boolean;
  /** This calendar month (UTC) against the policy's limits, whatever the period. */
  month: { aiTokens: number; budget: number | null; sandboxSeconds: number; sandboxHours: number | null; resetsAt: string };
};

/** What the runner sends the API every few minutes: how long each room's sandbox was up since its last report. The id is the same when it's sent again. */
export const SandboxHoursReport = z.strictObject({
  id: z.uuid(),
  day: z.iso.date(),
  rooms: z.array(z.strictObject({ room: RoomCode, ms: z.number().int().positive().max(7 * 86_400_000) })).min(1).max(1000),
});
export type SandboxHoursReport = z.infer<typeof SandboxHoursReport>;

/** What the API tells the runner when a room's sandbox has to start: the month's hours may be used up. */
export const SandboxStartAnswer = z.object({ refusal: z.string().nullable() });
export type SandboxStartAnswer = z.infer<typeof SandboxStartAnswer>;

/** "2026-12" for a UTC date's month: from its first day, to the next month's. */
export function monthOf(now: Date): { from: string; resetsAt: string } {
  const [year, month] = [now.getUTCFullYear(), now.getUTCMonth()];
  return { from: new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10), resetsAt: new Date(Date.UTC(year, month + 1, 1)).toISOString() };
}

/** How much of a month's limit is used when the admins are told: nearly gone, and gone. */
export const BUDGET_WARNINGS = [80, 100] as const;

/** The furthest of those a month's use has reached, or null. */
export function budgetReached(used: number, budget: number | null): (typeof BUDGET_WARNINGS)[number] | null {
  if (budget === null || budget <= 0) return null;
  return [...BUDGET_WARNINGS].reverse().find((percent) => used * 100 >= budget * percent) ?? null;
}

/** The UTC days of a period that ends today, oldest first. */
export function daysOf(count: number, now: Date): string[] {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Array.from({ length: count }, (_, i) => new Date(today - (count - 1 - i) * 86_400_000).toISOString().slice(0, 10));
}
