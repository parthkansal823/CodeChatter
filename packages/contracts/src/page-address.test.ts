import { describe, expect, it } from "vitest";

import { PageAddress, PageName, pageNameFor, spaceName } from "./page-address.js";

describe("a published page's address", () => {
  it("is small letters, digits and single hyphens", () => {
    expect(PageName.parse(" Team-Handbook ")).toBe("team-handbook");
    for (const name of ["a", "2026-plan", "x".repeat(60)]) expect(PageName.safeParse(name).success, name).toBe(true);
    for (const name of ["", " ", "-a", "a-", "a--b", "a b", "a/b", "../x", "a.b", "नमस्ते", "аcme", "x".repeat(61)]) expect(PageName.safeParse(name).success, name).toBe(false);
  });

  it("starts with an organisation's short name, or a room's code", () => {
    for (const space of ["acme", "acme-labs", "e2e-1--2", "AB12CD"]) expect(PageAddress.safeParse({ space, name: "x" }).success, space).toBe(true);
    for (const space of ["", "Acme", "ABC", "a/b", "..", "-acme", "x".repeat(101)]) expect(PageAddress.safeParse({ space, name: "x" }).success, space).toBe(false);
  });

  it("never shows a personal workspace's name, which has its owner's id in it", () => {
    expect(spaceName({ slug: "acme", personal: false }, "AB12CD")).toBe("acme");
    expect(spaceName({ slug: "u-123", personal: true }, "AB12CD")).toBe("AB12CD");
    expect(spaceName({ slug: "Acme & Co", personal: false }, "AB12CD")).toBe("AB12CD");
  });

  it("no organisation's name reads as a room's code", () => {
    // Codes are in capitals, and an organisation whose short name has some is under its rooms' codes.
    expect(spaceName({ slug: "ZZ99ZZ", personal: false }, "AB12CD")).toBe("AB12CD");
  });

  it("is suggested from the page's title", () => {
    expect(pageNameFor("Setting up: the project (2026)")).toBe("setting-up-the-project-2026");
    expect(pageNameFor("Café & crème")).toBe("cafe-creme");
    expect(pageNameFor("नमस्ते 🚀")).toBe("");
    const long = pageNameFor(`${"word ".repeat(12)}end`);
    expect(PageName.safeParse(long).success && long.length <= 60).toBe(true);
  });
});
