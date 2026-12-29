import { describe, expect, it } from "vitest";

import { inQuietHours, QuietHours, quietSpan, type KeptQuietHours, type QuietTimes } from "./quiet-hours.js";

const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];
const hours = (times: QuietTimes[], zone = "Asia/Kolkata", since = "2026-01-01T00:00:00.000Z"): KeptQuietHours => ({ times, zone, since });
const night: QuietTimes = { days: EVERY_DAY, from: "22:00", to: "08:00" };
const at = (iso: string) => Date.parse(iso);
const span = (kept: KeptQuietHours, now: string, chosen: { kind: string; at: string; until?: string } | null = null) =>
  quietSpan(kept, chosen && { kind: chosen.kind, at: new Date(chosen.at), until: chosen.until ? new Date(chosen.until) : null }, at(now));

describe("what a schedule may be", () => {
  const kept = (times: unknown[], zone = "Asia/Kolkata") => QuietHours.safeParse({ times, zone }).success;
  it("takes a night, a whole day, several times, or none", () => {
    expect(kept([night])).toBe(true);
    expect(kept([{ days: [6, 0], from: "00:00", to: "00:00" }, { days: [1, 2, 3, 4, 5], from: "18:30", to: "09:00" }])).toBe(true);
    expect(kept([])).toBe(true);
  });
  it("refuses no days, a day twice, times and zones that aren't, an end at its start, too many, and the whole week", () => {
    for (const wrong of [{ ...night, days: [] }, { ...night, days: [1, 1] }, { ...night, days: [7] }, { ...night, from: "24:00" }, { ...night, to: "8" }, { ...night, from: "09:00", to: "09:00" }, { ...night, user: "ben" }]) expect(kept([wrong]), JSON.stringify(wrong)).toBe(false);
    expect(kept([night], "Mars/Olympus")).toBe(false);
    expect(kept(Array.from({ length: 5 }, () => ({ ...night, days: [1] })))).toBe(false);
    expect(kept([{ days: EVERY_DAY, from: "00:00", to: "00:00" }])).toBe(false);
    expect(kept([night, { days: EVERY_DAY, from: "07:00", to: "22:00" }])).toBe(false);
    expect(kept([night, { days: EVERY_DAY, from: "08:00", to: "21:59" }])).toBe(true);
  });
});

describe("when it's quiet", () => {
  it("is the night someone's in, or their next, by the clock where they are", () => {
    // 22:00 in India is 16:30 UTC.
    const tonight = { from: "2026-12-29T16:30:00.000Z", until: "2026-12-30T02:30:00.000Z" };
    expect(span(hours([night]), "2026-12-29T09:00:00Z")).toEqual(tonight);
    expect(span(hours([night]), "2026-12-29T16:30:00Z")).toEqual(tonight);
    expect(span(hours([night]), "2026-12-29T23:00:00Z")).toEqual(tonight);
    expect(span(hours([night]), "2026-12-30T02:30:00Z")?.from).toBe("2026-12-30T16:30:00.000Z");
    expect([inQuietHours(hours([night]), at("2026-12-29T16:29:59Z")), inQuietHours(hours([night]), at("2026-12-29T16:30:00Z")), inQuietHours(hours([night]), at("2026-12-30T02:30:00Z"))]).toEqual([false, true, false]);
  });

  it("begins on the days chosen: a Friday night is quiet until Saturday morning", () => {
    const weekdays = hours([{ days: [1, 2, 3, 4, 5], from: "22:00", to: "08:00" }], "UTC");
    // 2 January 2027 is a Saturday.
    expect(span(weekdays, "2027-01-02T03:00:00Z")).toEqual({ from: "2027-01-01T22:00:00.000Z", until: "2027-01-02T08:00:00.000Z" });
    expect(span(weekdays, "2027-01-02T12:00:00Z")?.from).toBe("2027-01-04T22:00:00.000Z");
  });

  it("makes times that touch one, so it says when it's really over", () => {
    const kept = hours([{ days: [1, 2, 3, 4, 5], from: "20:00", to: "08:00" }, { days: [6, 0], from: "00:00", to: "00:00" }], "UTC");
    const weekend = { from: "2027-01-01T20:00:00.000Z", until: "2027-01-04T00:00:00.000Z" };
    for (const now of ["2027-01-01T21:00:00Z", "2027-01-02T12:00:00Z", "2027-01-03T23:59:00Z"]) expect(span(kept, now)).toEqual(weekend);
  });

  it("keeps to the clock when it changes, in both directions", () => {
    const berlin = hours([night], "Europe/Berlin");
    // To summer time on 28 March 2027, and back on 31 October: that night is an hour shorter, then longer.
    expect(span(berlin, "2027-03-28T00:30:00Z")).toEqual({ from: "2027-03-27T21:00:00.000Z", until: "2027-03-28T06:00:00.000Z" });
    expect(span(berlin, "2027-03-28T12:00:00Z")).toEqual({ from: "2027-03-28T20:00:00.000Z", until: "2027-03-29T06:00:00.000Z" });
    expect(span(berlin, "2027-10-31T00:30:00Z")).toEqual({ from: "2027-10-30T20:00:00.000Z", until: "2027-10-31T07:00:00.000Z" });
    expect(span(hours([night], "America/New_York"), "2027-01-10T12:00:00Z")).toEqual({ from: "2027-01-10T03:00:00.000Z", until: "2027-01-10T13:00:00.000Z" });
  });
});

describe("a status chosen meanwhile", () => {
  const now = "2026-12-29T18:00:00Z"; // half past eleven at night in India
  const tonight = { from: "2026-12-29T16:30:00.000Z", until: "2026-12-30T02:30:00.000Z" };
  it("holds until the night is over, or its own end", () => {
    expect(span(hours([night]), now, { kind: "available", at: "2026-12-29T17:00:00Z" })?.from).toBe("2026-12-30T16:30:00.000Z");
    expect(span(hours([night]), now, { kind: "busy", at: "2026-12-29T17:00:00Z", until: "2026-12-29T19:00:00Z" })).toEqual({ from: "2026-12-29T19:00:00.000Z", until: tonight.until });
    expect(span(hours([night]), now, { kind: "busy", at: "2026-12-29T17:00:00Z", until: "2026-12-31T00:00:00Z" })?.from).toBe("2026-12-30T16:30:00.000Z");
  });
  it("doesn't when it was chosen before the night, or before there was a schedule, or is Do not disturb itself", () => {
    expect(span(hours([night]), now, { kind: "busy", at: "2026-12-29T16:00:00Z" })).toEqual(tonight);
    expect(span(hours([night], "Asia/Kolkata", "2026-12-29T17:30:00.000Z"), now, { kind: "busy", at: "2026-12-29T17:00:00Z" })).toEqual(tonight);
    expect(span(hours([night]), now, { kind: "dnd", at: "2026-12-29T17:00:00Z", until: "2026-12-29T18:30:00Z" })).toEqual(tonight);
  });
  it("is all there is without a schedule", () => {
    expect(quietSpan(null, null)).toBeNull();
    expect(quietSpan(hours([]), null)).toBeNull();
    expect(inQuietHours(null)).toBe(false);
  });
});
