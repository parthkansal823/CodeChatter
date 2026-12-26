import { describe, expect, it } from "vitest";

import { DEFAULT_ORG_POLICY, OrgPolicy, policyNeedsPerson, policyRefusal, readOrgPolicy } from "./org-policy.js";

const member = { orgMember: true, twoFactor: false };
const outsider = { orgMember: false, twoFactor: true };

describe("an organisation's policy", () => {
  it("changes nothing until it's set", () => {
    expect(policyNeedsPerson(DEFAULT_ORG_POLICY)).toBe(false);
    expect(policyRefusal(DEFAULT_ORG_POLICY, { orgMember: false, twoFactor: false }, "workspace")).toBeNull();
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
    expect(readOrgPolicy(null)).toEqual(DEFAULT_ORG_POLICY);
  });

  it("refuses a rule nobody knows, or one left out, when saving", () => {
    expect(OrgPolicy.safeParse({ ai: false }).success).toBe(false);
    expect(OrgPolicy.safeParse({ ...DEFAULT_ORG_POLICY, gone: true }).success).toBe(false);
  });
});
