import assert from "node:assert/strict";
import { test } from "node:test";

import { withRecent } from "./recent";

test("the page you leave is next to the one you open, each once", () => {
  assert.deepEqual(withRecent([], "a", null), ["a"]);
  assert.deepEqual(withRecent([], "b", "a"), ["b", "a"]);
  assert.deepEqual(withRecent(["b", "a"], "a", "b"), ["a", "b"]);
  assert.deepEqual(withRecent(["c", "b", "a"], "a", "c"), ["a", "c", "b"]);
  assert.deepEqual(withRecent(["a"], "a", "a"), ["a"]);
});

test("only so many are kept", () => {
  const many = Array.from({ length: 30 }, (_, i) => `page-${i}`);
  const kept = withRecent(many, "new", "page-0");
  assert.equal(kept.length, 12);
  assert.deepEqual(kept.slice(0, 3), ["new", "page-0", "page-1"]);
});
