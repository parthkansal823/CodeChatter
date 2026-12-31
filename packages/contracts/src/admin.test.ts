import { describe, expect, it } from "vitest";

import { AdminLocksQuery, AdminLogExportQuery, AdminLogQuery } from "./admin.js";

describe("the server log's filters", () => {
  it("has a page of fifty and nothing chosen when nothing is asked", () => {
    expect(AdminLogQuery.parse({})).toEqual({ person: "", address: "", limit: 50 });
    expect(AdminLocksQuery.parse({})).toEqual({ days: 1 });
  });

  it("takes an address or the start of one, and nothing else as an address", () => {
    for (const address of ["203.0.113.7", "203.0.113.", "2001:db8::1", "2001:db8:", "::ffff:127.0.0.1", ""]) expect(AdminLogQuery.safeParse({ address }).success, address).toBe(true);
    for (const address of ["%", "203_", "somewhere", "203.0.113.0/24", "1".repeat(65)]) expect(AdminLogQuery.safeParse({ address }).success, address).toBe(false);
  });

  it("refuses dates the wrong way round, kinds and lengths it doesn't know, and settings that aren't its own", () => {
    const [early, late] = ["2026-12-01T00:00:00.000Z", "2026-12-02T00:00:00.000Z"];
    expect(AdminLogQuery.safeParse({ from: early, to: late }).success).toBe(true);
    expect(AdminLogQuery.safeParse({ from: late, to: early }).success).toBe(false);
    // A file has all of it, so there's no page to ask for.
    expect(AdminLogExportQuery.parse({ kind: "admins", from: early, to: late })).toEqual({ kind: "admins", from: early, to: late, person: "", address: "" });
    for (const wrong of [{ from: late, to: early }, { limit: "50" }, { before: "0199a000-0000-7000-8000-000000000001" }]) expect(AdminLogExportQuery.safeParse(wrong).success).toBe(false);
    for (const wrong of [{ kind: "rooms" }, { limit: "0" }, { limit: "201" }, { before: "1" }, { orgId: "acme" }]) expect(AdminLogQuery.safeParse(wrong).success, JSON.stringify(wrong)).toBe(false);
    expect(AdminLocksQuery.parse({ days: "7" })).toEqual({ days: 7 });
    for (const days of ["0", "2", "365", "all"]) expect(AdminLocksQuery.safeParse({ days }).success, days).toBe(false);
  });
});
