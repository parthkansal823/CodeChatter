/** Tokens for API Studio's requests: when one is asked for, renewed or given up on, and signing in through a window, with a server and a browser stood in for. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { beforeEach, test } from "node:test";

import { oauthKey, type HttpSendInput, type HttpSendResult, type OAuthSetup } from "@codechatter/contracts";

import { getOAuthToken, setOAuthToken } from "./local-store";
import { newToken, NoTokenError, signIn, tokenFor } from "./oauth-session";

const memory = () => {
  const items = new Map<string, string>();
  return { items, getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => void items.set(key, value), removeItem: (key: string) => void items.delete(key) };
};
type Popup = { opener: unknown; closed: boolean; close: () => void; location: { replace: (url: string) => void } };
const page = { localStorage: memory(), sessionStorage: memory(), popup: null as Popup | null, opened: "" };

beforeEach(() => {
  page.localStorage = memory();
  page.sessionStorage = memory();
  page.opened = "";
  page.popup = { opener: "us", closed: false, close() { this.closed = true; }, location: { replace: (url) => void (page.opened = url) } };
  (globalThis as Record<string, unknown>).window = {
    localStorage: page.localStorage, sessionStorage: page.sessionStorage, location: { origin: "https://cc.example" }, open: () => page.popup,
  };
});

const client: OAuthSetup = {
  grant: "clientCredentials", authUrl: "", tokenUrl: "https://id.example/token", clientId: "app", clientSecret: "s3", scope: "read", audience: "", clientIn: "header", username: "", password: "",
};
const person: OAuthSetup = { ...client, grant: "authorizationCode", authUrl: "https://id.example/authorize?prompt=login", clientSecret: "" };
let rooms = 0;
/** A place of its own for each test: the store remembers what it has read. */
const somewhere = () => ({ roomId: `R${++rooms}`, userId: "u1", envKey: "" });
const json = (status: number, body: unknown): HttpSendResult =>
  ({ ok: true, target: "internet", status, statusText: "", headers: [], body: JSON.stringify(body), bodyEncoding: "text", size: 0, truncated: false, redirects: [], timing: { firstByteMs: 1, totalMs: 1 } }) as unknown as HttpSendResult;
/** A server that answers in turn, and what it was asked. */
const server = (...answers: Array<HttpSendResult | (() => HttpSendResult)>) => {
  const asked: Array<Record<string, string>> = [];
  const send = async (input: HttpSendInput) => {
    asked.push(Object.fromEntries(new URLSearchParams(input.body ?? "")));
    await new Promise((resolve) => setTimeout(resolve, 5));
    const next = answers[asked.length - 1];
    if (!next) throw new Error("Asked once too often.");
    return typeof next === "function" ? next() : next;
  };
  return { asked, send };
};

test("a token is asked for once, kept for this tab, and used until it runs out", async () => {
  const place = somewhere();
  const { asked, send } = server(json(200, { access_token: "one", expires_in: 3600 }), json(200, { access_token: "two", expires_in: 3600 }));
  const both = await Promise.all([tokenFor(place, client, send), tokenFor(place, client, send)]);
  assert.deepEqual(both.map((token) => token.access), ["one", "one"]);
  assert.equal((await tokenFor(place, client, send)).access, "one");
  assert.deepEqual(asked, [{ grant_type: "client_credentials", scope: "read" }]);
  assert.equal(page.localStorage.items.size, 0);
  assert.equal(page.sessionStorage.items.size, 1);

  setOAuthToken(place, oauthKey(client), { ...both[0]!, expiresAt: Date.now() + 5000 });
  assert.equal((await tokenFor(place, client, send)).access, "two");
  // Another environment, app or server is another token.
  assert.equal(getOAuthToken({ ...place, envKey: "e2" }, oauthKey(client)), null);
  assert.equal(getOAuthToken(place, oauthKey({ ...client, tokenUrl: "https://elsewhere.example/token" })), null);
});

test("one that ran out is renewed, and its refresh token kept when no new one comes", async () => {
  const place = somewhere();
  const { asked, send } = server(json(200, { access_token: "two", expires_in: 60 }));
  setOAuthToken(place, oauthKey(person), { access: "one", type: "Bearer", refresh: "r1", expiresAt: 1 });
  assert.equal((await tokenFor(place, person, send)).access, "two");
  assert.deepEqual(asked, [{ grant_type: "refresh_token", refresh_token: "r1", client_id: "app" }]);
  assert.equal(getOAuthToken(place, oauthKey(person))!.refresh, "r1");
});

test("a refresh token the server won't take is let go; one it couldn't be asked about isn't", async () => {
  const place = somewhere();
  const old = { access: "one", type: "Bearer", refresh: "r1", expiresAt: 1 };
  setOAuthToken(place, oauthKey(person), old);
  const away = server({ ok: false, code: "refused", message: "Nothing answered." } as unknown as HttpSendResult, json(503, {}));
  await assert.rejects(tokenFor(place, person, away.send), /Nothing answered/);
  await assert.rejects(tokenFor(place, person, away.send), /503/);
  assert.equal(getOAuthToken(place, oauthKey(person))!.refresh, "r1");
  await assert.rejects(tokenFor(place, person, server(json(400, { error: "invalid_grant" })).send), (error: Error) => error instanceof NoTokenError && /run out. Sign in again/.test(error.message));
  assert.equal(getOAuthToken(place, oauthKey(person)), null);
  await assert.rejects(tokenFor(place, person, server().send), /Sign in first/);

  // An app that signs in as itself just does it again.
  setOAuthToken(place, oauthKey(client), old);
  const { asked, send } = server(json(400, { error: "invalid_grant" }), json(200, { access_token: "new" }));
  assert.equal((await tokenFor(place, client, send)).access, "new");
  assert.deepEqual(asked.map((form) => form.grant_type), ["refresh_token", "client_credentials"]);
});

test("a refusal is said in words, and stopping doesn't wait for the server", async () => {
  await assert.rejects(newToken(somewhere(), client, server(json(401, { error: "invalid_client", error_description: "No such app" })).send), /client secret is wrong\. No such app\./);
  const stop = new AbortController();
  const waiting = tokenFor(somewhere(), client, () => new Promise(() => {}), stop.signal);
  stop.abort();
  await assert.rejects(waiting, { name: "AbortError" });
});

/** What the page at the callback address says (app/frames/oauth). */
const answer = (said: Record<string, string>) => {
  const channel = new BroadcastChannel("cc-oauth");
  channel.postMessage({ state: "", code: "", error: "", description: "", ...said });
  setTimeout(() => channel.close(), 50);
};
const asksAt = async () => {
  while (!page.opened) await new Promise((resolve) => setTimeout(resolve, 2));
  return new URL(page.opened);
};

test("signing in: the window goes to the server, and only its own answer counts", async () => {
  const place = somewhere();
  const { asked, send } = server(json(200, { access_token: "mine", refresh_token: "r1", expires_in: 3600 }));
  const signing = signIn(place, person, send, new AbortController().signal);
  const url = await asksAt();
  assert.equal(page.popup!.opener, null);
  assert.equal(url.origin + url.pathname, "https://id.example/authorize");
  const said = Object.fromEntries(url.searchParams);
  assert.deepEqual({ ...said, state: "", code_challenge: "" }, {
    prompt: "login", response_type: "code", client_id: "app", redirect_uri: "https://cc.example/frames/oauth", scope: "read", state: "", code_challenge: "", code_challenge_method: "S256",
  });
  answer({ state: "somebody else's", code: "stolen" });
  answer({ state: said.state!, code: "c1" });
  assert.equal((await signing).access, "mine");
  const { code_verifier: verifier = "", ...form } = asked[0]!;
  assert.deepEqual(form, { grant_type: "authorization_code", code: "c1", redirect_uri: "https://cc.example/frames/oauth", client_id: "app" });
  assert.equal(createHash("sha256").update(verifier).digest("base64url"), said.code_challenge);
  assert.equal(getOAuthToken(place, oauthKey(person))!.refresh, "r1");
});

test("signing in that doesn't work says why, and closes the window", async () => {
  const refused = signIn(somewhere(), person, server().send, new AbortController().signal);
  answer({ state: (await asksAt()).searchParams.get("state")!, error: "access_denied", description: "You said no" });
  await assert.rejects(refused, /The sign-in was refused\. You said no\./);
  assert.equal(page.popup!.closed, true);

  const stop = new AbortController();
  const stopped = signIn(somewhere(), person, server().send, stop.signal);
  stop.abort();
  await assert.rejects(stopped, { name: "AbortError" });

  page.popup = null;
  await assert.rejects(signIn(somewhere(), person, server().send, stop.signal), /blocked the sign-in window/);
});
