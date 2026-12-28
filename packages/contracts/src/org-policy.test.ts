import { describe, expect, it } from "vitest";

import { DEFAULT_ORG_POLICY, OrgPolicy, policyNeedsPerson, policyRefusal, publicPages, readOrgPolicy, RETENTION_CHOICES, UNUSED_ROOM_CHOICES, UNUSED_ROOM_NOTICE_DAYS } from "./org-policy.js";

const member = { orgMember: true, twoFactor: false };
const outsider = { orgMember: false, twoFactor: true };

describe("an organisation's policy", () => {
  it("changes nothing until it's set", () => {
    expect(policyNeedsPerson(DEFAULT_ORG_POLICY)).toBe(false);
    expect(policyRefusal(DEFAULT_ORG_POLICY, { orgMember: false, twoFactor: false }, "workspace")).toBeNull();
  });

  it("needs to know who's asking for either of its rules about people", () => {
    expect(policyNeedsPerson({ ...DEFAULT_ORG_POLICY, requireTwoFactor: true })).toBe(true);
    expect(policyNeedsPerson({ ...DEFAULT_ORG_POLICY, guests: false })).toBe(true);
    expect(policyRefusal({ ...DEFAULT_ORG_POLICY, guests: false }, { orgMember: false, twoFactor: true }, "workspace")?.message).toContain("only lets its own members in");
    expect(policyRefusal({ ...DEFAULT_ORG_POLICY, requireTwoFactor: true }, { orgMember: true, twoFactor: false }, "workspace")?.message).toContain("two-factor");
  });

  it("keeps chat and the audit log until told otherwise, and never for less than the least", () => {
    expect(readOrgPolicy({ ai: false })).toMatchObject({ ai: false, chatDays: null, auditDays: null });
    expect(readOrgPolicy({ chatDays: 90, auditDays: 1 })).toMatchObject({ chatDays: 90, auditDays: null });
    for (const change of [{ chatDays: 6 }, { auditDays: 29 }, { chatDays: 0 }, { chatDays: 3651 }, { chatDays: 30.5 }]) expect(OrgPolicy.safeParse({ ...DEFAULT_ORG_POLICY, ...change }).success).toBe(false);
    for (const days of RETENTION_CHOICES) expect(OrgPolicy.safeParse({ ...DEFAULT_ORG_POLICY, chatDays: days, auditDays: days }).success).toBe(true);
  });

  it("keeps every room until told otherwise, and always for longer than its owners are given to open it", () => {
    expect(DEFAULT_ORG_POLICY.unusedRoomDays).toBeNull();
    expect(readOrgPolicy({ unusedRoomDays: 1 }).unusedRoomDays).toBeNull();
    for (const days of UNUSED_ROOM_CHOICES) {
      expect(OrgPolicy.safeParse({ ...DEFAULT_ORG_POLICY, unusedRoomDays: days }).success).toBe(true);
      expect(days).toBeGreaterThan(UNUSED_ROOM_NOTICE_DAYS);
    }
    for (const days of [0, 59, 60.5, 3651]) expect(OrgPolicy.safeParse({ ...DEFAULT_ORG_POLICY, unusedRoomDays: days }).success).toBe(false);
  });

  it("keeps people from outside out when guests are off", () => {
    const policy = { ...DEFAULT_ORG_POLICY, guests: false };
    expect(policyRefusal(policy, outsider, "workspace")?.code).toBe("policy.guests");
    expect(policyRefusal(policy, member, "workspace")).toBeNull();
  });

  it("asks everyone for two-factor sign-in, guests too", () => {
    const policy = { ...DEFAULT_ORG_POLICY, requireTwoFactor: true };
    expect(policyRefusal(policy, member, "workspace")?.code).toBe("policy.two-factor");
    expect(policyRefusal(policy, { orgMember: false, twoFactor: false }, "workspace")?.code).toBe("policy.two-factor");
    expect(policyRefusal(policy, { ...member, twoFactor: true }, "workspace")).toBeNull();
    expect(policyRefusal(policy, outsider, "workspace")).toBeNull();
  });

  it("lets an interview's candidate in, but not its interviewers past two-factor", () => {
    const policy = { ...DEFAULT_ORG_POLICY, requireTwoFactor: true, guests: false };
    expect(policyRefusal(policy, { orgMember: false, twoFactor: false }, "interview")).toBeNull();
    expect(policyRefusal(policy, member, "interview")?.code).toBe("policy.two-factor");
  });

  it("reads what was stored before a rule existed, and what makes no sense, as the defaults", () => {
    expect(readOrgPolicy({ ai: false })).toEqual({ ...DEFAULT_ORG_POLICY, ai: false });
    expect(readOrgPolicy({ ai: "no", gone: true, aiMonthlyTokens: -5 })).toEqual(DEFAULT_ORG_POLICY);
    expect(readOrgPolicy({ aiMonthlyTokens: 50_000 }).aiMonthlyTokens).toBe(50_000);
    expect(readOrgPolicy({ sandboxMonthlyHours: 0 }).sandboxMonthlyHours).toBeNull();
    expect(readOrgPolicy({ sandboxMonthlyHours: 200 }).sandboxMonthlyHours).toBe(200);
    expect(readOrgPolicy(null)).toEqual(DEFAULT_ORG_POLICY);
  });

  it("refuses a rule nobody knows, or one left out, when saving", () => {
    expect(OrgPolicy.safeParse({ ai: false }).success).toBe(false);
    expect(OrgPolicy.safeParse({ ...DEFAULT_ORG_POLICY, gone: true }).success).toBe(false);
  });
});

describe("pages published to the web", () => {
  it("need an organisation that allows both public rooms and people from outside, and a room that isn't an interview's or a demo guest's", () => {
    const room = { kind: "workspace", guest: false } as const;
    expect(publicPages(DEFAULT_ORG_POLICY, room)).toBe("allowed");
    expect(publicPages(DEFAULT_ORG_POLICY, { ...room, kind: "interview" })).toBe("interview");
    expect(publicPages(DEFAULT_ORG_POLICY, { ...room, guest: true })).toBe("demo");
    expect(publicPages({ ...DEFAULT_ORG_POLICY, publicRooms: false }, room)).toBe("organisation");
    expect(publicPages({ ...DEFAULT_ORG_POLICY, guests: false }, room)).toBe("organisation");
  });
});
