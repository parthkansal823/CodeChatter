/**
 * When a status ends: the choices in the dialog as moments in the person's own time zone,
 * and those moments as words ("until 3:40 PM", "until midnight", "until Monday 4 January").
 */
export const STATUS_ENDS = ["none", "30m", "1h", "4h", "today", "week", "at"] as const;
export type StatusEnd = (typeof STATUS_ENDS)[number];
export const STATUS_END_LABEL: Record<StatusEnd, string> = {
  none: "Until I change it",
  "30m": "30 minutes",
  "1h": "1 hour",
  "4h": "4 hours",
  today: "Today",
  week: "This week",
  at: "A time I choose",
};

const MINUTES: Partial<Record<StatusEnd, number>> = { "30m": 30, "1h": 60, "4h": 240 };

/** Midnight at the end of the day `days` after this one. A day isn't always 24 hours, so the calendar does the counting. */
const midnightAfter = (now: Date, days: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + days + 1);

/** The moment a choice means, null for one that doesn't end or a chosen time that's gone. `at` is what a date and time field holds. A week ends on Sunday. */
export function endOf(end: StatusEnd, now: Date, at = ""): Date | null {
  const minutes = MINUTES[end];
  if (minutes) return new Date(now.getTime() + minutes * 60_000);
  if (end === "today") return midnightAfter(now, 0);
  if (end === "week") return midnightAfter(now, (7 - now.getDay()) % 7);
  if (end === "at") {
    const chosen = new Date(at);
    return chosen > now ? chosen : null;
  }
  return null;
}

/** A moment as a date and time field wants it: local, to the minute. */
export function fieldTime(at: Date): string {
  const two = (value: number) => String(value).padStart(2, "0");
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}T${two(at.getHours())}:${two(at.getMinutes())}`;
}

export function untilText(until: string | null, now = new Date()): string {
  if (!until) return "";
  const at = new Date(until);
  const midnight = at.getHours() === 0 && at.getMinutes() === 0;
  if (midnight && at.getTime() === midnightAfter(now, 0).getTime()) return "until midnight";
  const day = at.toLocaleDateString("en", { weekday: "long", day: "numeric", month: "long" });
  if (midnight) return `until ${day}`;
  const time = at.toLocaleTimeString("en", { hour: "numeric", minute: "2-digit" }).replace(/\u202f/g, " ");
  return at.toDateString() === now.toDateString() ? `until ${time}` : `until ${day}, ${time}`;
}
