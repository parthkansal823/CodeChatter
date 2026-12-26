/** What an organisation's rooms have used (Settings, Usage): runs, tests and the AI, by UTC day, room and person. Counts only: never what was run or asked. */
import { z } from "zod";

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
export type OrgUsageDay = UsageCounts & { day: string; people: number };
export type OrgUsage = {
  /** Every day of the period, oldest first, quiet ones too. */
  days: OrgUsageDay[];
  totals: UsageCounts & { people: number; rooms: number };
  /** The most used, by AI tokens then runs. `name` is null once a room or an account is gone; `id` is null for what no person did (code and automations). */
  rooms: Array<UsageCounts & { id: string; name: string | null }>;
  people: Array<UsageCounts & { id: string | null; name: string | null }>;
  /** Some of the tokens are our estimate, as not every model says what it used. */
  estimated: boolean;
  /** This calendar month (UTC) against the policy's budget, whatever the period. */
  month: { aiTokens: number; budget: number | null; resetsAt: string };
};

/** "2026-12" for a UTC date's month: from its first day, to the next month's. */
export function monthOf(now: Date): { from: string; resetsAt: string } {
  const [year, month] = [now.getUTCFullYear(), now.getUTCMonth()];
  return { from: new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10), resetsAt: new Date(Date.UTC(year, month + 1, 1)).toISOString() };
}

/** How much of a budget is used when the admins are told: nearly gone, and gone. */
export const AI_BUDGET_WARNINGS = [80, 100] as const;

/** The furthest of those a month's tokens have reached, or null. */
export function budgetReached(used: number, budget: number | null): (typeof AI_BUDGET_WARNINGS)[number] | null {
  if (budget === null || budget <= 0) return null;
  return [...AI_BUDGET_WARNINGS].reverse().find((percent) => used * 100 >= budget * percent) ?? null;
}

/** The UTC days of a period that ends today, oldest first. */
export function daysOf(count: number, now: Date): string[] {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Array.from({ length: count }, (_, i) => new Date(today - (count - 1 - i) * 86_400_000).toISOString().slice(0, 10));
}
