/**
 * Do not disturb on a schedule: the times of the week someone keeps for themself, on the clock
 * where they are. Within them their status is Do not disturb (person-status.ts), unless they've
 * chosen one since they began: then theirs holds until these times are over.
 */
import { z } from "zod";

import { isTimezone } from "./schedule.js";

export const QUIET_TIMES_MAX = 4;
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const DAY_MINUTES = 24 * 60;

const Clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Write a time as 22:00.");
/** Minutes since midnight. */
const minutesOf = (clock: string) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3));

export const QuietTimes = z
  .strictObject({
    /** The days they begin on, Sunday being 0. */
    days: z.array(z.number().int().min(0).max(6)).min(1, "Choose at least one day.").max(7).refine((days) => new Set(days).size === days.length, "Each day once."),
    from: Clock,
    /** On the next day when it's not after `from`. Midnight to midnight is the whole day. */
    to: Clock,
  })
  .refine(({ from, to }) => from !== to || from === "00:00", { path: ["to"], message: "Choose an end that isn't its start." });
export type QuietTimes = z.infer<typeof QuietTimes>;

/** Whether nothing of the week is left: that's no schedule, and nobody would hear of anything again. */
function allWeek(times: QuietTimes[]): boolean {
  const week = new Uint8Array(7 * DAY_MINUTES);
  for (const { days, from, to } of times) {
    for (const day of days) {
      const length = (minutesOf(to) - minutesOf(from) + DAY_MINUTES) % DAY_MINUTES || DAY_MINUTES;
      for (let n = 0; n < length; n += 1) week[(day * DAY_MINUTES + minutesOf(from) + n) % week.length] = 1;
    }
  }
  return times.length > 0 && week.every(Boolean);
}

/** No times: no schedule. */
export const QuietHours = z.strictObject({
  times: z.array(QuietTimes).max(QUIET_TIMES_MAX).refine((times) => !allWeek(times), "Leave some time when people can reach you."),
  zone: z.string().min(1).max(64).refine(isTimezone, "That isn't a timezone we know."),
});
export type QuietHours = z.infer<typeof QuietHours>;
/** With when it was set: a status chosen before that doesn't stand in its way. */
export type KeptQuietHours = QuietHours & { since: string };
/** A stretch of quiet: the one someone's in, or the next. */
export type QuietSpan = { from: string; until: string };

const formats = new Map<string, Intl.DateTimeFormat>();
/** What the clock in a zone reads at a moment, as if it were UTC. */
function clockAt(at: number, zone: string): number {
  let format = formats.get(zone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" });
    formats.set(zone, format);
  }
  const parts: Record<string, number> = {};
  for (const { type, value } of format.formatToParts(at)) parts[type] = Number(value);
  return Date.UTC(parts.year!, parts.month! - 1, parts.day!, parts.hour! % 24, parts.minute!);
}

/** The stretches around now, a week back and a week on, with those that touch made one ("until" is when it's really over). */
function spans({ times, zone }: QuietHours, now: number): Array<{ from: number; until: number }> {
  const minute = Math.floor(now / MINUTE) * MINUTE;
  const ahead = (at: number) => clockAt(at, zone) - at;
  const here = ahead(minute);
  // The clocks change twice a year: the rest of the time one difference does for all of it.
  const steady = here === ahead(minute - 9 * DAY) && here === ahead(minute + 10 * DAY);
  const momentOf = (wall: number) => {
    if (steady) return wall - here;
    const guess = wall - ahead(wall - here);
    return wall - ahead(guess);
  };
  const today = Math.floor((minute + here) / DAY) * DAY;
  const all: Array<{ from: number; until: number }> = [];
  for (let day = today - 7 * DAY; day <= today + 8 * DAY; day += DAY) {
    for (const { days, from, to } of times) {
      if (!days.includes(new Date(day).getUTCDay())) continue;
      const until = day + (minutesOf(to) > minutesOf(from) ? 0 : DAY) + minutesOf(to) * MINUTE;
      all.push({ from: momentOf(day + minutesOf(from) * MINUTE), until: momentOf(until) });
    }
  }
  all.sort((a, b) => a.from - b.from);
  const joined: typeof all = [];
  for (const span of all) {
    const last = joined.at(-1);
    if (last && span.from <= last.until) last.until = Math.max(last.until, span.until);
    else joined.push({ ...span });
  }
  return joined;
}

/** Whether someone's schedule says it's quiet now, whatever they've chosen. */
export const inQuietHours = (hours: QuietHours | null | undefined, now = Date.now()): boolean => Boolean(hours) && spans(hours!, now).some(({ from, until }) => from <= now && now < until);

/** The stretch someone is in, or their next, leaving out what a status they chose during it covers. Do not disturb chosen in it changes nothing. */
export function quietSpan(hours: KeptQuietHours | null | undefined, chosen: { kind: string; at: Date; until: Date | null } | null, now = Date.now()): QuietSpan | null {
  if (!hours) return null;
  for (const { from, until } of spans(hours, now)) {
    if (until <= now) continue;
    const theirs = chosen !== null && chosen.kind !== "dnd" && chosen.at.getTime() >= Math.max(from, Date.parse(hours.since)) ? (chosen.until?.getTime() ?? until) : from;
    const begins = Math.max(from, theirs);
    if (begins < until) return { from: new Date(begins).toISOString(), until: new Date(until).toISOString() };
  }
  return null;
}
