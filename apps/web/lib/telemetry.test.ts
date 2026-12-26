// Run from apps/runner: tsx --test <absolute path>
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";

import { WEB_PAGES } from "@codechatter/contracts/web-pages";

import { asReport, flush, reportError, reportVital } from "./telemetry";

const sent: Array<{ url: string; body: Promise<string> }> = [];
Object.defineProperty(globalThis, "navigator", { configurable: true, value: { sendBeacon: (url: string, body: Blob) => sent.push({ url, body: body.text() }) } });
const take = async () => Promise.all(sent.splice(0).map(async ({ body }) => JSON.parse(await body)));

test("the pages it knows are the signed-in pages there are", () => {
  const app = join(import.meta.dirname, "../app");
  const pages = ["(app)", "(ide)"].flatMap((group) =>
    readdirSync(join(app, group), { recursive: true, encoding: "utf8" })
      .filter((file) => /(^|[\\/])page\.tsx$/.test(file))
      .map((file) => `/${relative(".", file).replaceAll("\\", "/").replace(/\/?page\.tsx$/, "")}`),
  );
  assert.deepEqual([...WEB_PAGES].sort(), pages.sort());
});

test("a report says the page's pattern, never the room's code", async () => {
  reportVital({ name: "LCP", value: 900 }, "/rooms/ABC123");
  reportError(new TypeError("x is not a function"), "/rooms/ABC123");
  flush();
  const [report, ...more] = await take();
  assert.equal(more.length, 0);
  assert.equal(report.page, "/rooms/[roomId]");
  assert.deepEqual(report.vitals, [{ name: "LCP", value: 900 }]);
  assert.equal(report.errors[0].message, "TypeError: x is not a function");
});

test("nothing is sent from pages for people who aren't signed in, or when there's nothing to say", async () => {
  reportVital({ name: "LCP", value: 900 }, "/");
  reportError(new Error("broken"), "/interview/secret-token");
  flush();
  assert.deepEqual(await take(), []);
});

test("the same error once, and at most ten on a page load, five to a report", async () => {
  for (let i = 0; i < 30; i += 1) {
    reportError(new Error("again"), "/dashboard");
    reportError(new Error(`number ${i}`), "/dashboard");
  }
  flush();
  const reports = await take();
  assert.ok(reports.every((report) => report.errors.length <= 5));
  assert.equal(reports.flatMap((report) => report.errors).length, 9); // one of the ten was the first test's
});

test("what the browser or an extension does by itself isn't an error of ours", () => {
  const extension = Object.assign(new Error("boom"), { stack: "Error: boom\n at chrome-extension://abc/x.js:1:1" });
  for (const error of [new DOMException("stopped", "AbortError"), "ResizeObserver loop completed with undelivered notifications.", "Script error.", extension, undefined, {}]) assert.equal(asReport(error), null);
  assert.equal(asReport(Object.assign(new Error("m".repeat(900)), { digest: "123" }))?.message.length, 300);
});
