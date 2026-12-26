import { describe, expect, it } from "vitest";

import { webPage, WebTelemetry } from "./web-telemetry.js";

describe("the page an address belongs to", () => {
  it("is a pattern, so no room code or id is in it", () => {
    expect(["/rooms/ABC123", "/interviews/3f1c", "/interviews/batches/9", "/settings/usage", "/dashboard/"].map(webPage)).toEqual(["/rooms/[roomId]", "/interviews/[id]", "/interviews/batches/[id]", "/settings/usage", "/dashboard"]);
  });
  it("is the page itself before a pattern it also fits", () => {
    expect(["/interviews/new", "/interviews/questions/new"].map(webPage)).toEqual(["/interviews/new", "/interviews/questions/new"]);
  });
  it("is \"other\" for anything else", () => {
    expect(["/", "", "/rooms", "/rooms/", "/rooms/A/files", "/interview/secret-token", "/wp-admin"].map(webPage)).toEqual(Array(7).fill("other"));
  });
});

describe("what a browser may report", () => {
  it("is a known page, with known measures", () => {
    expect(WebTelemetry.parse({ page: "/dashboard", vitals: [{ name: "LCP", value: 812.4 }] })).toEqual({ page: "/dashboard", vitals: [{ name: "LCP", value: 812.4 }], errors: [] });
    for (const bad of [{ page: "/rooms/ABC123" }, { page: "other", vitals: [{ name: "FID", value: 1 }] }, { page: "other", vitals: [{ name: "LCP", value: -1 }] }, { page: "other", vitals: [{ name: "LCP", value: Infinity }] }]) expect(WebTelemetry.safeParse(bad).success).toBe(false);
  });
  it("is bounded", () => {
    const error = { message: "x" };
    for (const bad of [{ page: "other", errors: Array(6).fill(error) }, { page: "other", errors: [{ message: "x".repeat(301) }] }, { page: "other", errors: [{ message: "x", stack: "x".repeat(2001) }] }, { page: "other", errors: [{ message: "  " }] }]) expect(WebTelemetry.safeParse(bad).success).toBe(false);
  });
});
