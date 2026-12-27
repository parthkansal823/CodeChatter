import { describe, expect, it } from "vitest";

import { discover, readDescription } from "./discovery.js";
import { proofOf } from "./domain-proof.js";

const issuer = "https://id.acme.com/realms/main";
const said = { issuer, authorization_endpoint: `${issuer}/auth`, token_endpoint: `${issuer}/token`, userinfo_endpoint: `${issuer}/userinfo`, jwks_uri: `${issuer}/keys` };
const refusal = (more: object, typed = issuer) => {
  try {
    readDescription(typed, { ...said, ...more });
    return null;
  } catch (error) {
    return (error as Error).message;
  }
};

describe("readDescription", () => {
  it("takes the addresses, and the way to send the secret", () => {
    expect(readDescription(issuer, said).endpoints).toEqual({ authorization: `${issuer}/auth`, token: `${issuer}/token`, userInfo: `${issuer}/userinfo`, jwks: `${issuer}/keys`, tokenAuth: "client_secret_basic" });
    expect(readDescription(issuer, { ...said, userinfo_endpoint: undefined }).endpoints.userInfo).toBeNull();
    expect(readDescription(issuer, { ...said, token_endpoint_auth_methods_supported: ["private_key_jwt", "client_secret_post"] }).endpoints.tokenAuth).toBe("client_secret_post");
  });
  it("keeps the issuer as the provider writes it, whatever was typed at its end", () => {
    expect(readDescription(issuer, { ...said, issuer: `${issuer}/` }).issuer).toBe(`${issuer}/`);
    expect(readDescription(`${issuer}/`, said).issuer).toBe(issuer);
  });
  it("refuses one it can't use, and says why", () => {
    expect(refusal({ issuer: "https://login.microsoftonline.com/{tenantid}/v2.0" })).toMatch(/your own tenant/);
    expect(refusal({ issuer: "https://id.other.example" })).toMatch(/calls itself https:\/\/id\.other\.example/);
    expect(refusal({ response_types_supported: ["id_token"] })).toMatch(/authorization code/);
    expect(refusal({ response_types_supported: ["code id_token", "code"] })).toBeNull();
    expect(refusal({ token_endpoint_auth_methods_supported: ["private_key_jwt"] })).toMatch(/client secret/);
    expect(refusal({ jwks_uri: undefined })).toMatch(/not as an OpenID Connect provider/);
    expect(refusal({ token_endpoint: "javascript:alert(1)" })).toMatch(/not as an OpenID Connect provider/);
  });
});

it("doesn't call an address inside the server's network", async () => {
  await expect(discover("https://127.0.0.1", [])).rejects.toThrow(/isn't on the public internet/);
  await expect(discover("http://id.acme.com", [])).rejects.toThrow(/https/);
});

it("the record is under the domain it proves", () => {
  expect(proofOf("acme.com", "abc")).toEqual({ name: "_codechatter.acme.com", value: "codechatter-domain=abc" });
});
