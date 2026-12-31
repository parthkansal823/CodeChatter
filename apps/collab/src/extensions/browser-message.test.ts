import assert from "node:assert/strict";
import { test } from "node:test";

import { readBrowserMessage } from "./browser-message.js";

test("reads what a message is, and its id", () => {
  const message = { type: "checkpoint", request: "r1", kind: "manual" };
  assert.deepEqual(readBrowserMessage(JSON.stringify(message)), { type: "checkpoint", request: "r1", message });
  assert.equal(readBrowserMessage(JSON.stringify({ type: "checkpoint", request: "r".repeat(100) }))?.request.length, 64);
});

test("an id that can't be made into text is no id", () => {
  for (const request of [{ toString: null, valueOf: null }, [[]], 7, null, undefined]) {
    assert.equal(readBrowserMessage(JSON.stringify({ type: "checkpoint", request }))?.request, "");
  }
});

test("what isn't an object is nothing", () => {
  for (const payload of ["", "{", "null", "7", '"checkpoint"']) assert.equal(readBrowserMessage(payload), null);
});
