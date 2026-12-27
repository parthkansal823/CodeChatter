import { describe, expect, it } from "vitest";

import { isKept, tidyUserBody } from "./scim-body.js";

const PATCH = "urn:ietf:params:scim:api:messages:2.0:PatchOp";
const USER = "urn:ietf:params:scim:schemas:core:2.0:User";
const ENTERPRISE = "urn:ietf:params:scim:schemas:extension:enterprise:2.0:User";

describe("what's kept of what a directory says", () => {
  it("knows its own attributes however they're written", () => {
    for (const path of ["userName", "USERNAME", "active", "name.givenName", 'emails[type eq "work"].value', `${USER}:displayName`, `${USER.toLowerCase()}:name.familyName`]) expect(isKept(path), path).toBe(true);
    for (const path of ["password", "phoneNumbers", 'addresses[type eq "home"].streetAddress', `${ENTERPRISE}:manager`, `${ENTERPRISE}:department`, "title", "", "[x]", "urn:"]) expect(isKept(path), path).toBe(false);
  });

  it("leaves the rest out of a person", () => {
    expect(
      tidyUserBody("POST", {
        schemas: [USER, ENTERPRISE],
        userName: "ana@example.com",
        name: { givenName: "Ana" },
        emails: [{ value: "ana@example.com", primary: true }],
        active: true,
        externalId: "00u1",
        password: "a password",
        phoneNumbers: [{ value: "555" }],
        [ENTERPRISE]: { manager: { value: "7" } },
        title: "Engineer",
      }),
    ).toEqual({ schemas: [USER], userName: "ana@example.com", name: { givenName: "Ana" }, emails: [{ value: "ana@example.com", primary: true }], active: true, externalId: "00u1" });
  });

  it("leaves the rest out of a change, whichever way it's written", () => {
    expect(
      tidyUserBody("PATCH", {
        schemas: [PATCH],
        Operations: [
          { op: "Replace", path: "active", value: "False" },
          { op: "Add", path: 'phoneNumbers[type eq "work"].value', value: "555" },
          { op: "replace", value: { displayName: "Ana", title: "Engineer", [`${ENTERPRISE}:department`]: "R&D" } },
          { op: "replace", value: { password: "a password" } },
        ],
      }),
    ).toEqual({ schemas: [PATCH], Operations: [{ op: "Replace", path: "active", value: "False" }, { op: "replace", value: { displayName: "Ana" } }] });
  });

  it("says when there's nothing left to change", () => {
    expect(tidyUserBody("PATCH", { schemas: [PATCH], operations: [{ op: "replace", path: "title", value: "Engineer" }] })).toBeNull();
  });

  it("leaves mistakes for whoever reads it next to point out", () => {
    for (const body of [null, "text", [], { schemas: [PATCH] }, { schemas: [PATCH], Operations: [] }, { schemas: [PATCH], Operations: "active" }, { schemas: [PATCH], Operations: [5] }]) expect(tidyUserBody("PATCH", body)).toEqual(body);
  });
});
