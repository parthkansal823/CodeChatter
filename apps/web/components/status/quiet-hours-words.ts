/** Someone's quiet times in words: "Mon to Fri, 10:00 PM to 8:00 AM". */
import type { QuietTimes } from "@codechatter/contracts";

/** A week as people here read it: Monday first. */
export const WEEK = [1, 2, 3, 4, 5, 6, 0] as const;
export const DAY_NAME = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
const short = (day: number) => DAY_NAME[day]!.slice(0, 3);

export function daysText(days: readonly number[]): string {
  const chosen = WEEK.filter((day) => days.includes(day));
  if (chosen.length === 7) return "Every day";
  if (chosen.length === 2 && chosen[0] === 6) return "Weekends";
  // Days that follow each other are a stretch, from three on; a pair reads better named.
  const runs: number[][] = [];
  for (const day of chosen) {
    const run = runs.at(-1);
    if (run && WEEK.indexOf(day as (typeof WEEK)[number]) === WEEK.indexOf(run.at(-1) as (typeof WEEK)[number]) + 1) run.push(day);
    else runs.push([day]);
  }
  return runs.flatMap((run) => (run.length > 2 ? [`${short(run[0]!)} to ${short(run.at(-1)!)}`] : run.map(short))).join(", ");
}

const clockText = (clock: string) => new Date(`2026-01-01T${clock}:00`).toLocaleTimeString("en", { hour: "numeric", minute: "2-digit" }).replace(/\u202f/g, " ");

export const isAllDay = ({ from, to }: Pick<QuietTimes, "from" | "to">) => from === "00:00" && to === "00:00";
export const endsNextDay = ({ from, to }: Pick<QuietTimes, "from" | "to">) => to <= from && !isAllDay({ from, to });

export const timesText = (times: QuietTimes): string => `${daysText(times.days)}, ${isAllDay(times) ? "all day" : `${clockText(times.from)} to ${clockText(times.to)}`}`;
