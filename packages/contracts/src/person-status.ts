/**
 * A person's status (step 5 of the roadmap): Available, Busy, Away or Do not disturb, with a
 * few words and an end if they like. Everyone they share a room with sees it, on every device.
 *
 * What's kept is what they chose. What it is now is worked out by whoever reads it
 * (`statusNow`), so a status ends on time with no job to run and nobody's page open. Do not
 * disturb on a schedule (quiet-hours.ts) begins and ends the same way.
 */
import { z } from "zod";

import type { QuietSpan } from "./quiet-hours.js";

export const STATUS_KINDS = ["available", "busy", "away", "dnd"] as const;
export type StatusKind = (typeof STATUS_KINDS)[number];
export const STATUS_LABEL: Record<StatusKind, string> = { available: "Available", busy: "Busy", away: "Away", dnd: "Do not disturb" };
export const STATUS_MESSAGE_MAX = 80;
/** With no key pressed or pointer moved this long, in any tab or on any device, someone is away. */
export const AWAY_AFTER_MS = 15 * 60_000;

/** The message as people see it: one line, without control characters or the ones that turn text around. */
const oneLine = (text: string) => text.replace(/[\p{Cc}\u2028\u2029\u202A-\u202E\u2066-\u2069]+/gu, " ").replace(/ +/g, " ").trim();
/** An emoji is one character to the person typing it, though it's two or more to a program. */
export const messageLength = (text: string) => [...text].length;

export const StatusInput = z.strictObject({
  kind: z.enum(STATUS_KINDS),
  message: z
    .string()
    .max(1000)
    .transform(oneLine)
    .refine((text) => messageLength(text) <= STATUS_MESSAGE_MAX, `Keep it to ${STATUS_MESSAGE_MAX} characters.`)
    .default(""),
  until: z.iso
    .datetime({ offset: true })
    .refine((at) => Date.parse(at) > Date.now(), "That time has passed.")
    .refine((at) => Date.parse(at) < Date.now() + 366 * 24 * 3600_000, "Choose a time within a year.")
    .nullable()
    .default(null),
});
export type StatusInput = z.input<typeof StatusInput>;

/**
 * What's known about a person: what they chose, whether they've stopped using every tab they
 * have open, and when their schedule next says not to disturb them (not the schedule itself).
 */
export type PersonStatus = { kind: StatusKind; message: string; until: string | null; idle: boolean; quiet: QuietSpan | null };
export type StatusNow = { kind: StatusKind; message: string; until: string | null };

export const AVAILABLE: StatusNow = { kind: "available", message: "", until: null };

/** The quiet time someone's schedule has them in, if it does just now. */
export const quietNow = ({ quiet }: Pick<PersonStatus, "quiet">, now = Date.now()): QuietSpan | null => (quiet && Date.parse(quiet.from) <= now && now < Date.parse(quiet.until) ? quiet : null);

/**
 * What a status is at a moment: over once its time has passed, and Away by itself only when nothing else was chosen. At someone's quiet times it's
 * Do not disturb, with their words still beside it. Away they chose themself stays, as it says more: they aren't here (and `isQuiet` all the same).
 */
export function statusNow(status: PersonStatus | undefined, now = Date.now()): StatusNow {
  if (!status) return AVAILABLE;
  const over = status.until !== null && Date.parse(status.until) <= now;
  const { kind, message, until } = over ? AVAILABLE : status;
  const quiet = quietNow(status, now);
  if (quiet && kind !== "away") {
    const ends = quiet.until;
    // Theirs, when that lasts longer than the schedule's.
    return { kind: "dnd", message, until: kind === "dnd" && (until === null || Date.parse(until) > Date.parse(ends)) ? until : ends };
  }
  return kind === "available" && status.idle ? { kind: "away", message, until } : { kind, message, until };
}

/** Whether nothing should pop up for someone, or be mailed to them, just now. */
export const isQuiet = (status: PersonStatus | undefined, now = Date.now()): boolean => status !== undefined && (quietNow(status, now) !== null || statusNow(status, now).kind === "dnd");

/** Whether there's anything to say about someone: most people, most of the time, are just available. */
export const isPlain = (status: StatusNow) => status.kind === "available" && !status.message;

/** The people you share a room with who have a status, and you, by their ids. */
export type StatusList = Record<string, PersonStatus>;
export type StatusEvent = { userId: string; status: PersonStatus };

declare module "./chat.js" {
  interface ServerToClientEvents {
    /** Someone you share a room with (or you, on another device) has a different status. */
    "status:changed": (event: StatusEvent) => void;
  }
  interface ClientToServerEvents {
    /** This tab hasn't been used for a while, or is being used again. */
    "status:idle": (idle: boolean) => void;
  }
}
