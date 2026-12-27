import { describe, expect, it } from "vitest";

import { domainOf, privateSsoOrigins, refusedByClaims, ssoOrgId, ssoProviderId, ssoRedirectUri } from "./sso.js";

describe("domainOf", () => {
  it.each([["Asha@Acme.com", "acme.com"], [" a@b.co ", "b.co"]])("%s", (email, domain) => expect(domainOf(email)).toBe(domain));
  // Programs don't agree which part of these is the domain, so none of them is.
  it.each(["boss@evil.example@acme.com", '"a@acme.com"@evil.example', "acme.com", "@acme.com", "a@", "", null, 7])("%s has none", (email) => expect(domainOf(email)).toBeNull());
});

describe("refusedByClaims", () => {
  const input = { email: "asha@acme.com", claims: {} as Record<string, unknown>, issuer: "https://id.acme.com", domains: ["acme.com", "acme.co.uk"] };
  const code = (more: Partial<typeof input>) => refusedByClaims({ ...input, ...more })?.error ?? null;

  it("lets in an address at one of the organisation's own domains", () => {
    expect(code({})).toBeNull();
    expect(code({ email: "Asha@ACME.co.uk", claims: { email_verified: true } })).toBeNull();
  });
  it("and no other: not one below it, or one that ends like it", () => {
    for (const email of ["a@mail.acme.com", "a@notacme.com", "a@acme.com.evil.example", "a@evil.example@acme.com", ""]) expect(code({ email })).toBe("SSO_WRONG_DOMAIN");
    expect(code({ domains: [] })).toBe("SSO_WRONG_DOMAIN");
  });
  it("refuses an address the provider says isn't confirmed, however it says so", () => {
    for (const email_verified of [false, "false", "False"]) expect(code({ claims: { email_verified } })).toBe("SSO_EMAIL_UNVERIFIED");
  });
  it("takes a Google account only from the company's own Workspace", () => {
    const issuer = "https://accounts.google.com";
    expect(code({ issuer, claims: { email_verified: true } })).toBe("SSO_WRONG_DOMAIN");
    expect(code({ issuer, claims: { hd: "elsewhere.example" } })).toBe("SSO_WRONG_DOMAIN");
    expect(code({ issuer, claims: { hd: "Acme.com" } })).toBeNull();
  });
});

describe("privateSsoOrigins", () => {
  const start = "http://localhost:8080/api/auth/sign-in/sso";
  it("trusts a host in the server's network only where the provider is called from", () => {
    expect(privateSsoOrigins(start, ["id.internal:8443"])).toEqual(["https://id.internal:8443", "http://id.internal:8443"]);
    expect(privateSsoOrigins("http://localhost:8080/api/auth/sso/callback/sso-1?code=2", ["id.internal"])).toContain("https://id.internal:*");
    for (const url of ["http://localhost:8080/api/auth/sign-in/email", "http://localhost:8080/api/auth/sso/register", undefined]) expect(privateSsoOrigins(url, ["id.internal"])).toEqual([]);
  });
  it("leaves out the usual port, as a browser does", () => {
    expect(privateSsoOrigins(start, ["id.internal:443"])[0]).toBe("https://id.internal");
    expect(privateSsoOrigins(start, ["id.internal:80"])[1]).toBe("http://id.internal");
  });
});

it("a provider's id is its organisation's", () => {
  expect(ssoOrgId(ssoProviderId("org-1"))).toBe("org-1");
  for (const other of ["google", "credential", "sso-", null]) expect(ssoOrgId(other)).toBeNull();
  expect(ssoRedirectUri("https://code.example.com", "1")).toBe("https://code.example.com/api/auth/sso/callback/sso-1");
});
