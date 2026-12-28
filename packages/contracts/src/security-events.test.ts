import { describe, expect, it } from "vitest";

import { DEFAULT_ORG_POLICY } from "./org-policy.js";
import { SECURITY_ACTIONS, SECURITY_LEVELS, securityChecks, securityLevel, securityWords } from "./security-events.js";

describe("what a security team watches", () => {
  it("leaves the everyday out", () => {
    for (const [action, data] of [["room.create", { name: "A", visibility: "private" }], ["room.update", { name: "B" }], ["repo.commit", { files: 2 }], ["repo.gist", { secretsAllowed: [] }], ["dev.start", null], ["toString", {}], ["constructor", null]] as const) {
      expect(securityLevel(action, data)).toBeNull();
    }
  });

  it("counts an owner's or admin's account for more", () => {
    for (const [action, manager, other] of [["account.locked", "high", "medium"], ["account.two-factor-off", "high", "medium"], ["account.new-device", "medium", "low"]] as const) {
      expect(securityLevel(action, { manages: true })).toBe(manager);
      expect(securityLevel(action, { manages: false })).toBe(other);
      expect(securityLevel(action, null)).toBe(other);
    }
  });

  it("tells a role that runs the organisation from one that doesn't", () => {
    for (const action of ["org.invite", "org.member.role", "org.member.accept", "org.scim.role"]) {
      expect(securityLevel(action, { role: "admin" })).toBe("medium");
      expect(securityLevel(action, { role: "member,owner" })).toBe("medium");
      expect(securityLevel(action, { role: "member" })).toBe("low");
      expect(securityLevel(action, { role: ["owner"] })).toBe("low");
    }
  });

  it("knows a policy that lets more through", () => {
    expect(securityLevel("org.policy", { requireTwoFactor: false })).toBe("medium");
    expect(securityLevel("org.policy", { auditDays: 90, publicRooms: true })).toBe("medium");
    expect(securityLevel("org.policy", { requireTwoFactor: true, guests: false })).toBe("low");
    expect(securityWords("org.policy", { guests: true }).title).toBe("A policy was loosened");
  });

  it("says look now for keys that got out, a lost domain and the whole organisation downloaded", () => {
    expect(securityLevel("repo.commit", { secretsAllowed: [{ path: "a", line: 1, kind: "x" }] })).toBe("high");
    expect(securityLevel("secret.shared", { kinds: ["GitHub token"] })).toBe("high");
    expect(securityLevel("org.sso", { domainLost: "a.example" })).toBe("high");
    expect(securityLevel("org.sso", { issuer: null })).toBe("high");
    expect(securityLevel("org.sso", { domainProved: "a.example" })).toBe("medium");
    expect(securityLevel("org.export", {})).toBe("high");
  });

  it("checks an organisation as it is, not only what its rules say", () => {
    const facts = { policy: DEFAULT_ORG_POLICY, withoutTwoFactor: 3, owners: 1, publicRooms: 2, guests: 1, sso: false, sentOn: { hooks: 0, failing: false } };
    expect(securityChecks(facts).filter(({ ok }) => ok).map(({ id }) => id)).toEqual(["kept"]);
    const strict = { ...facts, owners: 2, sso: true, sentOn: { hooks: 1, failing: false }, policy: { ...DEFAULT_ORG_POLICY, requireTwoFactor: true, publicRooms: false, guests: false, auditDays: 90 } };
    expect(securityChecks(strict).filter(({ ok }) => !ok)).toEqual([{ id: "kept", ok: false, count: 90 }]);
    expect(securityChecks({ ...facts, withoutTwoFactor: 0, publicRooms: 0, guests: 0, owners: 2, sso: true, sentOn: { hooks: 2, failing: false } }).every(({ ok }) => ok)).toBe(true);
    // Sent on, but not arriving.
    expect(securityChecks({ ...strict, sentOn: { hooks: 1, failing: true } }).find(({ id }) => id === "sent-on")).toEqual({ id: "sent-on", ok: false, count: 1 });
  });

  it("has a title and something to do for each", () => {
    expect(SECURITY_ACTIONS.length).toBeGreaterThan(30);
    for (const action of SECURITY_ACTIONS) {
      const { title, next } = securityWords(action, {});
      expect(title).toMatch(/^[A-Z].*[^.]$/);
      expect(next).toMatch(/\.$/);
      const level = securityLevel(action, {});
      if (level !== null) expect(SECURITY_LEVELS).toContain(level);
    }
    expect(securityWords("something.new", {})).toEqual({ title: "something.new", next: "" });
  });
});
