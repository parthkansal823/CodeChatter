import { describe, expect, it } from "vitest";

import { budgetReached, daysOf, monthOf, OrgUsageQuery } from "./org-usage.js";

describe("an organisation's usage", () => {
  it("counts months and days in UTC, over a year's end too", () => {
    expect(monthOf(new Date("2026-12-31T23:59:59Z"))).toEqual({ from: "2026-12-01", resetsAt: "2027-01-01T00:00:00.000Z" });
    expect(daysOf(3, new Date("2027-01-01T00:00:01Z"))).toEqual(["2026-12-30", "2026-12-31", "2027-01-01"]);
  });

  it("warns when the AI budget is nearly gone, and when it is", () => {
    expect([0, 799, 800, 999, 1000, 5000].map((used) => budgetReached(used, 1000))).toEqual([null, null, 80, 80, 100, 100]);
    expect(budgetReached(1_000_000, null)).toBeNull();
  });

  it("takes only the periods the page offers", () => {
    expect(OrgUsageQuery.parse({})).toEqual({ days: 30 });
    expect(OrgUsageQuery.parse({ days: "7" })).toEqual({ days: 7 });
    expect(OrgUsageQuery.safeParse({ days: "3650" }).success).toBe(false);
  });
});
