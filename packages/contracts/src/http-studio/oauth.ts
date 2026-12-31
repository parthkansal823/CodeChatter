/**
 * OAuth 2.0 for API Studio's requests: what to ask an authorization server for, and what its answer says. The browser does the asking, through the API like
 * any other request. The token stays with whoever got it: a saved request only says how to get one.
 */
import { base64Utf8, substituteVariables, type RequestAuth, type VariableLookup } from "./request.js";
import type { HttpSendInput, HttpSendResult } from "./send.js";

export const OAUTH_GRANTS = ["clientCredentials", "authorizationCode", "password"] as const;
export type OAuthGrant = (typeof OAUTH_GRANTS)[number];

/** How a request gets its token. The user name and password are the ones of Basic auth. */
export type OAuthFields = {
  grant: OAuthGrant;
  /** Where someone signs in, for authorizationCode. */
  authUrl: string;
  tokenUrl: string;
  clientId: string;
  clientSecret: string;
  scope: string;
  /** Which API the token is for. Some servers (Auth0's) want it said. */
  audience: string;
  /** How the app says who it is: with Basic auth, as the standard asks, or in the form. */
  clientIn: "header" | "body";
};

export const emptyOAuth = (): OAuthFields => ({ grant: "clientCredentials", authUrl: "", tokenUrl: "", clientId: "", clientSecret: "", scope: "", audience: "", clientIn: "header" });

/** With its variables filled in. */
export type OAuthSetup = OAuthFields & { username: string; password: string };
export type OAuthToken = { access: string; /** How it's sent: "Bearer", nearly always. */ type: string; refresh: string | null; expiresAt: number | null };

const LABELS = { authUrl: "sign-in address", tokenUrl: "token address" } as const;

/** What a request's Auth tab comes to, or why it can't be used. */
export function oauthSetup(auth: RequestAuth, lookup: VariableLookup): { setup: OAuthSetup; problems: string[] } {
  const problems: string[] = [];
  const missing = new Set<string>();
  const fill = (text: string) => {
    const said = substituteVariables(text, lookup);
    said.missing.forEach((name) => missing.add(name));
    return said.text;
  };
  /** Only a web address: a room's other editors write this one, and it's opened in your browser. */
  const address = (key: keyof typeof LABELS) => {
    const text = fill(auth[key]).trim();
    if (!text) {
      problems.push(`Add the ${LABELS[key]} in the Auth tab.`);
      return "";
    }
    const full = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `http://${text}`;
    if (missing.size === 0 && !webAddress(full)) problems.push(`The ${LABELS[key]} has to be a web address, such as https://accounts.example.com/oauth.`);
    return full;
  };
  const code = auth.grant === "authorizationCode";
  const setup: OAuthSetup = {
    grant: auth.grant,
    authUrl: code ? address("authUrl") : "",
    tokenUrl: address("tokenUrl"),
    clientId: fill(auth.clientId).trim(),
    clientSecret: fill(auth.clientSecret).trim(),
    scope: fill(auth.scope).trim().replace(/\s+/g, " "),
    audience: fill(auth.audience).trim(),
    clientIn: auth.clientIn === "body" ? "body" : "header",
    username: auth.grant === "password" ? fill(auth.username) : "",
    password: auth.grant === "password" ? fill(auth.password) : "",
  };
  if (!setup.clientId && auth.grant !== "password") problems.push("Add the client ID in the Auth tab.");
  if (missing.size) problems.push(`No value for ${[...missing].map((name) => `{{${name}}}`).join(", ")}, which getting a token needs. Pick an environment, or add a value under Environments.`);
  return { setup, problems };
}

function webAddress(text: string): URL | null {
  try {
    const url = new URL(text);
    return (url.protocol === "https:" || url.protocol === "http:") && url.hostname ? url : null;
  } catch {
    return null;
  }
}

/**
 * Which token this is, for keeping it. A changed address, app or scope is another token: one server's refresh token is never sent to another, whoever changes the
 * address in the shared request.
 */
export const oauthKey = (setup: OAuthSetup): string => JSON.stringify([setup.grant, setup.authUrl, setup.tokenUrl, setup.clientId, setup.scope, setup.audience, setup.username]);

/** `challenge`: PKCE's, so that a code somebody else got hold of is no use to them. */
export function authorizeUrl(setup: OAuthSetup, asked: { state: string; challenge: string; method: "S256" | "plain"; redirectUri: string }): string {
  const url = webAddress(setup.authUrl);
  if (!url) throw new Error("The sign-in address isn't a web address.");
  const set = (name: string, value: string) => value && url.searchParams.set(name, value);
  set("response_type", "code");
  set("client_id", setup.clientId);
  set("redirect_uri", asked.redirectUri);
  set("scope", setup.scope);
  set("audience", setup.audience);
  set("state", asked.state);
  set("code_challenge", asked.challenge);
  set("code_challenge_method", asked.method);
  return url.toString();
}

export type TokenWish = { with: "grant" } | { with: "code"; code: string; verifier: string; redirectUri: string } | { with: "refresh"; refresh: string };

/** What's sent for a token (RFC 6749: a form, and the app's own name and secret beside it). */
export function tokenRequest(setup: OAuthSetup, wish: TokenWish): HttpSendInput {
  const form = new URLSearchParams();
  if (wish.with === "code") {
    form.set("grant_type", "authorization_code");
    form.set("code", wish.code);
    form.set("redirect_uri", wish.redirectUri);
    form.set("code_verifier", wish.verifier);
  } else if (wish.with === "refresh") {
    form.set("grant_type", "refresh_token");
    form.set("refresh_token", wish.refresh);
  } else {
    form.set("grant_type", setup.grant === "password" ? "password" : "client_credentials");
    if (setup.grant === "password") {
      form.set("username", setup.username);
      form.set("password", setup.password);
    }
    if (setup.scope) form.set("scope", setup.scope);
    if (setup.audience) form.set("audience", setup.audience);
  }
  const headers = [
    { name: "Accept", value: "application/json" },
    { name: "Content-Type", value: "application/x-www-form-urlencoded" },
  ];
  // An app with no secret (one in a browser or on a phone) only says its name.
  const byHeader = setup.clientIn === "header" && setup.clientId !== "" && setup.clientSecret !== "";
  if (byHeader) headers.push({ name: "Authorization", value: `Basic ${base64Utf8(`${formEncoded(setup.clientId)}:${formEncoded(setup.clientSecret)}`)}` });
  else {
    if (setup.clientId) form.set("client_id", setup.clientId);
    if (setup.clientSecret) form.set("client_secret", setup.clientSecret);
  }
  return { method: "POST", url: setup.tokenUrl, headers, body: form.toString() };
}

/** Section 2.3.1: encoded before it's put in the header, as an id may have a colon in it. */
const formEncoded = (text: string) => new URLSearchParams({ x: text }).toString().slice(2);

/** Servers' words for what went wrong (section 5.2), for people. Theirs come after, when there are any. */
const REFUSALS: Record<string, string> = {
  invalid_client: "It doesn't know this app, or the client secret is wrong",
  invalid_grant: "It didn't take the sign-in: it may be used up, out of date, or for another app",
  unauthorized_client: "This app isn't allowed to get a token this way",
  unsupported_grant_type: "It doesn't give tokens this way",
  invalid_scope: "It doesn't know one of the scopes",
  access_denied: "The sign-in was refused",
};

const short = (text: string) => (text.length > 300 ? `${text.slice(0, 299)}…` : text);
const sentence = (text: string) => (/[.!?…]$/.test(text) ? text : `${text}.`);
export const refusalText = (error: string, description: string): string => [REFUSALS[error] ?? `It said "${short(error)}"`, description && short(description)].filter(Boolean).map(sentence).join(" ");

/** A server's answer to tokenRequest. `now`: when it came. */
export function readToken(result: HttpSendResult, now: number): { ok: true; token: OAuthToken } | { ok: false; message: string } {
  if (!result.ok) return { ok: false, message: `Couldn't get a token: ${result.message}` };
  const said = result.bodyEncoding === "text" ? fieldsOf(result.body) : {};
  const text = (name: string) => (typeof said[name] === "string" ? (said[name] as string) : "");
  if (text("error")) return { ok: false, message: `The server wouldn't give a token (${result.status}). ${refusalText(text("error"), text("error_description"))}` };
  const access = text("access_token");
  if (result.status >= 300 || !access) return { ok: false, message: `The token address answered ${result.status} with no token in it. Check that address in the Auth tab.` };
  // It becomes a header.
  if (/[^\x21-\x7e]/.test(access)) return { ok: false, message: "The server's token has characters that can't be sent in a header." };
  const type = text("token_type");
  const seconds = Number(said.expires_in);
  return {
    ok: true,
    token: {
      access,
      type: !type || !/^[A-Za-z0-9_-]{1,32}$/.test(type) || type.toLowerCase() === "bearer" ? "Bearer" : type,
      refresh: text("refresh_token") || null,
      expiresAt: said.expires_in !== undefined && said.expires_in !== null && Number.isFinite(seconds) && seconds > 0 ? now + seconds * 1000 : null,
    },
  };
}

/** JSON, as the standard has it, or a form, as a few older servers answer. */
function fieldsOf(body: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(body) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return body.includes("=") && !body.includes("<") ? Object.fromEntries(new URLSearchParams(body)) : {};
  }
}

/** Good for long enough to be sent. */
export const isFresh = (token: OAuthToken, now: number): boolean => token.expiresAt === null || token.expiresAt - now > 30_000;
