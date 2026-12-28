/** When a status ends, and how that's said. Run with tsx, as the canvas engine's tests. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { endOf, fieldTime, untilText } from "./ends";

// A Wednesday afternoon, in whatever time zone this machine is in.
const now = new Date(2026, 11, 30, 15, 10, 20);

test("minutes and hours count from now", () => {
  assert.equal(endOf("30m", now)!.getTime() - now.getTime(), 30 * 60_000);
  assert.equal(endOf("4h", now)!.getTime() - now.getTime(), 4 * 3600_000);
});

test("today ends at midnight, and a week on Sunday night, across a new year", () => {
  assert.equal(endOf("today", now)!.getTime(), new Date(2026, 11, 31).getTime());
  assert.equal(endOf("week", now)!.getTime(), new Date(2027, 0, 4).getTime());
  assert.equal(endOf("week", new Date(2027, 0, 3, 23, 59))!.getTime(), new Date(2027, 0, 4).getTime());
  assert.equal(endOf("week", new Date(2027, 0, 4, 0, 1))!.getTime(), new Date(2027, 0, 11).getTime());
});

test("a chosen time is local, and one that's gone or empty is no end", () => {
  assert.equal(endOf("at", now, "2026-12-31T09:05")!.getTime(), new Date(2026, 11, 31, 9, 5).getTime());
  assert.equal(endOf("at", now, ""), null);
  assert.equal(endOf("at", now, "2026-12-30T15:10"), null);
  assert.equal(endOf("none", now), null);
  assert.equal(fieldTime(new Date(2027, 0, 4, 9, 5)), "2027-01-04T09:05");
});

test("the end in words", () => {
  const words = (at: Date) => untilText(at.toISOString(), now);
  assert.equal(untilText(null, now), "");
  assert.equal(words(new Date(2026, 11, 30, 15, 40)), "until 3:40 PM");
  assert.equal(words(endOf("today", now)!), "until midnight");
  assert.equal(words(endOf("week", now)!), "until Monday, January 4");
  assert.equal(words(new Date(2026, 11, 31, 9, 0)), "until Thursday, December 31, 9:00 AM");
});
