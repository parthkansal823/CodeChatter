import { describe, expect, it } from "vitest";

import { OrgSsoDomainInput, OrgSsoInput, OrgSsoRules, readDomain } from "./org-sso.js";

describe("readDomain", () => {
  it.each([
    ["acme.com", "acme.com"],
    ["  Acme.COM. ", "acme.com"],
    ["ravi@acme.com", "acme.com"],
    ["https://acme.com/about?x=1", "acme.com"],
    ["mail.acme.co.uk", "mail.acme.co.uk"],
    ["bücher.example", "xn--bcher-kva.example"],
  ])("%s is %s", (raw, domain) => expect(readDomain(raw)).toBe(domain));

  it.each(["", "acme", "localhost", "10.0.0.5", "[::1]", "acme..com", "-acme.com", "acme.com:8080", "ac me.com", "a_b.com", "*.acme.com", "acme.com%00", `${"a".repeat(64)}.com`])("%s isn't one", (raw) => expect(readDomain(raw)).toBeNull());

  it("says what to write", () => {
    const said = OrgSsoDomainInput.safeParse({ domain: "acme" });
    expect(said.error?.issues[0]?.message).toBe("Write a domain, such as example.com.");
  });
});

describe("OrgSsoInput", () => {
  const input = { name: "Acme", issuer: "https://acme.okta.com", clientId: "0oa1", clientSecret: "a-long-secret" };
  it("takes the description's address for the provider's", () => {
    expect(OrgSsoInput.parse({ ...input, issuer: "https://id.acme.com/realms/main/.well-known/openid-configuration" }).issuer).toBe("https://id.acme.com/realms/main");
  });
  it.each([
    [{ issuer: "acme.okta.com" }],
    [{ issuer: "https://user:pass@acme.okta.com" }],
    [{ issuer: "https://acme.okta.com/?tenant=1" }],
    [{ issuer: "ftp://acme.okta.com" }],
    [{ name: "<b>Acme</b>" }],
    [{ clientId: "two words" }],
    [{ clientSecret: "short" }],
    [{ scopes: ["admin"] }],
  ])("refuses %j", (wrong) => expect(OrgSsoInput.safeParse({ ...input, ...wrong }).success).toBe(false));
});

it("a sign-in lasts one of four lengths", () => {
  expect(OrgSsoRules.safeParse({ required: true, sessionHours: 24 }).success).toBe(true);
  expect(OrgSsoRules.safeParse({ required: true, sessionHours: 100_000 }).success).toBe(false);
});
