import assert from "node:assert/strict";
import { test } from "node:test";

import { daysText, endsNextDay, timesText } from "./quiet-hours-words";

test("the days, as people say them", () => {
  assert.equal(daysText([0, 1, 2, 3, 4, 5, 6]), "Every day");
  assert.equal(daysText([5, 4, 3, 2, 1]), "Mon to Fri");
  assert.equal(daysText([0, 6]), "Weekends");
  assert.equal(daysText([1, 2, 5]), "Mon, Tue, Fri");
  assert.equal(daysText([0, 5, 6, 1]), "Mon, Fri to Sun");
});

test("the times beside them", () => {
  assert.equal(timesText({ days: [1, 2, 3, 4, 5], from: "22:00", to: "08:30" }), "Mon to Fri, 10:00 PM to 8:30 AM");
  assert.equal(timesText({ days: [0, 6], from: "00:00", to: "00:00" }), "Weekends, all day");
  assert.deepEqual([endsNextDay({ from: "22:00", to: "08:00" }), endsNextDay({ from: "09:00", to: "17:00" }), endsNextDay({ from: "00:00", to: "00:00" }), endsNextDay({ from: "18:00", to: "00:00" })], [true, false, false, true]);
});
