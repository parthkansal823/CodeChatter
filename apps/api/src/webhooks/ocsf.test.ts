/** The shape OCSF 1.10.0 asks for. These findings were also checked with the schema's own validator (https://schema.ocsf.io/api/v2/validate). */
import { SECURITY_ACTIONS } from "@codechatter/contracts";
import { describe, expect, it } from "vitest";

import { ocsfFinding, ocsfPing, type SecurityFact } from "./ocsf.js";

const at = new Date("2026-01-02T03:04:05Z");
const LINK = "https://app.example/settings/security?org=org";
const org = { id: "org", name: "Example" };
const shared: SecurityFact = {
  id: "event", action: "secret.shared", at, level: "high", org, actor: { id: "sam", name: "Sam" }, about: null,
  target: { type: "room", id: "ABCD23", name: "Planning" }, data: { kinds: ["a key"] }, ip: "::ffff:203.0.113.7", userAgent: "Edge",
};

describe("a security event in OCSF", () => {
  it("is a detection finding, with who, where and what to do", () => {
    const finding = ocsfFinding(shared, LINK);
    expect(finding).toMatchObject({
      class_uid: 2004, category_uid: 2, activity_id: 1, type_uid: 200401, severity_id: 4, status_id: 1, is_alert: true, time: at.getTime(),
      message: "A key or password was written in a room's chat: Sam",
      metadata: { version: "1.10.0", uid: "event", event_code: "secret.shared", tenant_uid: "org", product: { name: "CodeChatter" } },
      finding_info: { uid: "event", src_url: LINK, created_time: at.getTime() },
      evidences: [{ actor: { user: { uid: "sam", name: "Sam" } }, src_endpoint: { ip: "203.0.113.7" }, http_request: { user_agent: "Edge" }, data: { kinds: ["a key"] } }],
      resources: [{ uid: "ABCD23", type: "room", name: "Planning" }, { uid: "org", type: "organization" }],
    });
    expect((finding.remediation as { desc: string }).desc).toMatch(/turn the old one off/);
  });

  it("says whom it's about when nobody did it, and leaves out what isn't known", () => {
    const finding = ocsfFinding({ ...shared, action: "account.locked", level: "medium", actor: null, about: { id: "alex", name: "Alex" }, target: { type: "user", id: "alex" }, ip: null, userAgent: null }, LINK);
    expect(finding.message).toMatch(/: Alex$/);
    const [evidence] = finding.evidences as Record<string, unknown>[];
    expect(Object.keys(evidence!).sort()).toEqual(["data", "user"]);
    expect(finding.resources).toEqual([{ uid: "org", type: "organization", name: "Example" }]);
  });

  it("closes the same finding, and opens it again", () => {
    const later = new Date(at.getTime() + 60_000);
    const closed = ocsfFinding(shared, LINK, { id: "look", at: later, by: { id: "kim", name: "Kim" }, note: "A test key", open: false });
    expect(closed).toMatchObject({ activity_id: 3, type_uid: 200403, status_id: 4, time: later.getTime(), finding_info: { uid: "event", modified_time: later.getTime() }, notes: [{ comment: "A test key", owner: { name: "Kim" } }] });
    expect((closed.metadata as { uid: string }).uid).not.toBe("event");
    expect(ocsfFinding(shared, LINK, { id: "again", at: later, by: null, note: null, open: true })).toMatchObject({ activity_id: 2, type_uid: 200402, status_id: 1 });
  });

  it("has a severity and a title for every event there is", () => {
    for (const action of SECURITY_ACTIONS) for (const level of ["high", "medium", "low"] as const) {
      const finding = ocsfFinding({ ...shared, action, level }, LINK);
      expect(finding.severity_id).toBe({ high: 4, medium: 3, low: 2 }[level]);
      expect((finding.finding_info as { title: string }).title).not.toBe(action);
    }
  });

  it("says that a test is one", () => {
    expect(ocsfPing("ping", at, org, LINK)).toMatchObject({ severity_id: 1, is_alert: false, message: "A test from CodeChatter. Nothing happened." });
  });
});
