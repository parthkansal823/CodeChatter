import assert from "node:assert/strict";
import { test } from "node:test";

import { niceTop } from "./nice-top";

test("the axis ends at a clean, even number at or above the largest value", () => {
  assert.deepEqual([0, 1, 2, 3, 7, 11, 21, 99, 100, 101, 4_100, 51_000].map(niceTop), [2, 2, 2, 4, 10, 20, 40, 100, 100, 200, 5_000, 100_000]);
});
