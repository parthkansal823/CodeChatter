import { describe, expect, it } from "vitest";

import { authorizeUrl, isFresh, oauthKey, oauthSetup, readToken, tokenRequest, type OAuthSetup } from "./oauth.js";
import { emptyAuth, resolveRequest, type RequestAuth } from "./request.js";
import { resolveSocket } from "./socket.js";
import type { HttpSendResult } from "./send.js";

const VALUES: Record<string, string> = { host: "https://login.example.com", secret: "s:cret /1", id: "app 1" };
const lookup = (name: string) => VALUES[name];
const auth = (patch: Partial<RequestAuth> = {}): RequestAuth => ({ ...emptyAuth(), type: "oauth2", tokenUrl: "{{host}}/token", clientId: "{{id}}", clientSecret: "{{secret}}", scope: " read   write ", ...patch });
const setupOf = (patch: Partial<RequestAuth> = {}): OAuthSetup => {
  const { setup, problems } = oauthSetup(auth(patch), lookup);
  expect(problems).toEqual([]);
  return setup;
};
const answer = (body: unknown, status = 200): HttpSendResult => ({
  ok: true, target: "internet", status, statusText: "", headers: [], body: typeof body === "string" ? body : JSON.stringify(body), bodyEncoding: "text", size: 0, truncated: false, timing: { totalMs: 1, firstByteMs: 1 },
});
const form = (body: string | null) => Object.fromEntries(new URLSearchParams(body ?? ""));

describe("what a request says about its token", () => {
  it("has its variables filled in", () => {
    expect(setupOf()).toMatchObject({ tokenUrl: "https://login.example.com/token", clientId: "app 1", clientSecret: "s:cret /1", scope: "read write", authUrl: "", username: "" });
  });

  it("says what's missing, by name", () => {
    expect(oauthSetup(auth({ tokenUrl: "", clientId: "" }), lookup).problems).toEqual(["Add the token address in the Auth tab.", "Add the client ID in the Auth tab."]);
    expect(oauthSetup(auth({ clientSecret: "{{nowhere}}" }), lookup).problems.join()).toMatch(/No value for \{\{nowhere\}\}/);
    expect(oauthSetup(auth({ grant: "authorizationCode" }), lookup).problems).toEqual(["Add the sign-in address in the Auth tab."]);
    // An app may have no name of its own when someone's password is what counts.
    expect(oauthSetup(auth({ grant: "password", clientId: "", username: "ada", password: "p" }), lookup).problems).toEqual([]);
  });

  it("never opens anything but a web address: another editor wrote it", () => {
    for (const authUrl of ["javascript://x/%0aalert(1)", "javascript:alert(1)//://", "data:text/html,x", "file:///etc/passwd", "https://"]) {
      const { setup, problems } = oauthSetup(auth({ grant: "authorizationCode", authUrl }), lookup);
      const opened = () => new URL(authorizeUrl(setup, { state: "s", challenge: "c", method: "S256", redirectUri: "https://app/frames/oauth" })).protocol;
      if (problems.length === 0) expect(opened(), authUrl).toMatch(/^https?:$/);
      else expect(problems.join(), authUrl).toMatch(/has to be a web address/);
    }
  });

  it("is another token once the address, the app or the scope is another", () => {
    const key = oauthKey(setupOf());
    expect(oauthKey(setupOf())).toBe(key);
    for (const patch of [{ tokenUrl: "https://elsewhere.example/token" }, { clientId: "other" }, { scope: "read" }, { audience: "api" }]) expect(oauthKey(setupOf(patch))).not.toBe(key);
    // What it's kept under says no secrets.
    expect(key).not.toContain("s:cret");
  });
});

describe("asking for a token", () => {
  it("as the app itself, by Basic auth with both halves encoded", () => {
    const sent = tokenRequest(setupOf(), { with: "grant" });
    expect(sent).toMatchObject({ method: "POST", url: "https://login.example.com/token" });
    expect(form(sent.body)).toEqual({ grant_type: "client_credentials", scope: "read write" });
    const header = sent.headers.find(({ name }) => name === "Authorization")!.value;
    expect(atob(header.replace("Basic ", ""))).toBe("app+1:s%3Acret+%2F1");
  });

  it("or in the form", () => {
    const sent = tokenRequest(setupOf({ clientIn: "body", audience: "https://api.example.com" }), { with: "grant" });
    expect(form(sent.body)).toEqual({ grant_type: "client_credentials", scope: "read write", audience: "https://api.example.com", client_id: "app 1", client_secret: "s:cret /1" });
    expect(sent.headers.some(({ name }) => name === "Authorization")).toBe(false);
  });

  it("with someone's name and password", () => {
    expect(form(tokenRequest(setupOf({ grant: "password", username: "ada", password: "p&q=1", scope: "" }), { with: "grant" }).body)).toEqual({ grant_type: "password", username: "ada", password: "p&q=1" });
  });

  it("with a code from the browser, for an app with no secret", () => {
    const setup = setupOf({ grant: "authorizationCode", authUrl: "{{host}}/authorize?tenant=acme", clientSecret: "" });
    const url = new URL(authorizeUrl(setup, { state: "st", challenge: "ch", method: "S256", redirectUri: "http://localhost:8080/frames/oauth" }));
    expect(Object.fromEntries(url.searchParams)).toEqual({
      tenant: "acme", response_type: "code", client_id: "app 1", redirect_uri: "http://localhost:8080/frames/oauth", scope: "read write", state: "st", code_challenge: "ch", code_challenge_method: "S256",
    });
    expect(form(tokenRequest(setup, { with: "code", code: "c1", verifier: "v", redirectUri: "http://localhost:8080/frames/oauth" }).body)).toEqual({
      grant_type: "authorization_code", code: "c1", redirect_uri: "http://localhost:8080/frames/oauth", code_verifier: "v", client_id: "app 1",
    });
  });

  it("again, with the refresh token", () => {
    expect(form(tokenRequest(setupOf(), { with: "refresh", refresh: "r1" }).body)).toEqual({ grant_type: "refresh_token", refresh_token: "r1" });
  });
});

describe("a server's answer", () => {
  it("is a token, and until when", () => {
    expect(readToken(answer({ access_token: "a.b-c", token_type: "bearer", expires_in: 3600, refresh_token: "r" }), 1000)).toEqual({ ok: true, token: { access: "a.b-c", type: "Bearer", refresh: "r", expiresAt: 3_601_000 } });
    // Some give the seconds as text, and some don't say.
    expect(readToken(answer({ access_token: "a", expires_in: "60" }), 0)).toMatchObject({ token: { expiresAt: 60_000 } });
    expect(readToken(answer({ access_token: "a" }), 0)).toMatchObject({ token: { expiresAt: null, refresh: null } });
    expect(readToken(answer({ access_token: "a", expires_in: null, token_type: "DPoP" }), 0)).toMatchObject({ token: { expiresAt: null, type: "DPoP" } });
  });

  it("as a form, from an older server", () => {
    expect(readToken(answer("access_token=gho_1&scope=repo&token_type=bearer"), 0)).toMatchObject({ ok: true, token: { access: "gho_1" } });
    expect(readToken(answer("error=bad_verification_code&error_description=The+code+is+wrong."), 0)).toMatchObject({ ok: false, message: 'The server wouldn\'t give a token (200). It said "bad_verification_code". The code is wrong.' });
  });

  it("or why there's none", () => {
    expect(readToken(answer({ error: "invalid_client" }, 401), 0)).toMatchObject({ message: "The server wouldn't give a token (401). It doesn't know this app, or the client secret is wrong." });
    expect(readToken(answer("<html>Not found? a=1</html>", 404), 0)).toMatchObject({ message: expect.stringMatching(/answered 404 with no token/) });
    expect(readToken(answer("[]"), 0)).toMatchObject({ ok: false });
    expect(readToken({ ok: false, target: null, code: "refused", message: "Nothing listens there." }, 0)).toMatchObject({ message: "Couldn't get a token: Nothing listens there." });
  });

  it("can't put another header in", () => {
    for (const token of ["a\r\nX-Other: 1", "a b", "ä"]) expect(readToken(answer({ access_token: token }), 0), token).toMatchObject({ ok: false });
    expect(readToken(answer({ access_token: "a", token_type: "x\r\ny" }), 0)).toMatchObject({ token: { type: "Bearer" } });
  });

  it("isn't used in its last half minute", () => {
    const token = { access: "a", type: "Bearer", refresh: null, expiresAt: 100_000 };
    expect([isFresh(token, 60_000), isFresh(token, 80_000), isFresh({ ...token, expiresAt: null }, 80_000)]).toEqual([true, false, true]);
  });
});

describe("a request with OAuth", () => {
  const spec = { method: "GET" as const, url: "https://api.example.com", headers: [{ key: "authorization", value: "old", enabled: true }], auth: auth(), body: { mode: "none" as const, text: "", form: [], query: "", variables: "" } };
  it("has the token, in place of a header typed by hand", () => {
    expect(resolveRequest(spec, lookup, { access: "tok", type: "Bearer" }).input.headers).toEqual([{ name: "Authorization", value: "Bearer tok" }]);
    expect(resolveSocket({ ...spec, subprotocols: "" }, lookup, { access: "tok", type: "Bearer" }).input.headers).toEqual([{ name: "Authorization", value: "Bearer tok" }]);
  });
  it("isn't sent without one", () => {
    expect(resolveRequest(spec, lookup).problems).toEqual(["This request needs a token. Get one in the Auth tab."]);
  });
});
