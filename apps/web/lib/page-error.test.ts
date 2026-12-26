// Run from apps/runner: tsx --test <absolute path>
import assert from "node:assert/strict";
import { test } from "node:test";

import { API_BUSY, API_UNREACHABLE, errorReference, pageErrorKind } from "./page-error";

test("a tab from before an update is told to reload", () => {
  for (const message of ["Failed to load chunk /_next/static/chunks/1.js from module 2", "Loading chunk 12 failed.", "Failed to fetch dynamically imported module: https://a.test/x.js"]) assert.equal(pageErrorKind(new Error(message)), "stale");
  assert.equal(pageErrorKind(Object.assign(new Error("x"), { name: "ChunkLoadError" })), "stale");
});
test("no answer from the server isn't a broken page", () => {
  for (const message of ["fetch failed", "Failed to fetch", "NetworkError when attempting to fetch resource.", "Load failed"]) assert.equal(pageErrorKind(new TypeError(message)), "unreachable");
  const hidden = Object.assign(new Error("An error occurred in the Server Components render."), { digest: API_UNREACHABLE });
  assert.equal(pageErrorKind(hidden), "unreachable");
  assert.equal(errorReference(hidden), null);
});
test("asking for too much at once isn't either, from the server or the browser", () => {
  const hidden = Object.assign(new Error("An error occurred in the Server Components render."), { digest: API_BUSY });
  assert.equal(pageErrorKind(hidden), "busy");
  assert.equal(errorReference(hidden), null);
  assert.equal(pageErrorKind(Object.assign(new Error("Too many requests. Try again in 9 seconds."), { status: 429 })), "busy");
  assert.equal(pageErrorKind(Object.assign(new Error("No"), { status: 500 })), "broken");
});
test("everything else is", () => {
  for (const error of [new Error("x is undefined"), "text", null, undefined]) assert.equal(pageErrorKind(error), "broken");
});
test("the reference is the server's, when there is one", () => {
  assert.equal(errorReference(Object.assign(new Error("x"), { digest: "9182" })), "9182");
  assert.equal(errorReference(new Error("x")), null);
  assert.equal(errorReference({ digest: "9182" }), null);
});
