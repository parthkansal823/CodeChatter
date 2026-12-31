import type { FormPart } from "./multipart.js";
import { emptyOAuth, type OAuthFields, type OAuthToken } from "./oauth.js";
import type { HttpHeaderInput, HttpMethod, HttpSendInput } from "./send.js";

// The request model (stored in the room's Yjs `api` document)

export type KeyValue = { key: string; value: string; enabled: boolean };

export const BODY_MODES = ["none", "json", "text", "form", "multipart", "graphql"] as const;
export type BodyMode = (typeof BODY_MODES)[number];

/**
 * A field of a form. A file field says which file: one of the room's (`fileId`, with its path as the name), or one from somebody's own device,
 * which is only its name here. That file itself is never saved in the shared document, so everybody else picks their own.
 */
export type FormField = KeyValue & { id?: string; kind?: "text" | "file"; fileName?: string; fileId?: string; contentType?: string };

/** Every mode's fields are kept, so switching modes back and forth loses nothing. Both kinds of form have the same rows. */
export type RequestBody = { mode: BodyMode; text: string; form: FormField[]; query: string; variables: string };

export const AUTH_TYPES = ["none", "bearer", "basic", "apiKey", "oauth2"] as const;
export type AuthType = (typeof AUTH_TYPES)[number];

export type RequestAuth = {
  type: AuthType;
  token: string;
  username: string;
  password: string;
  /** API key name and value, sent as a header or a query parameter. */
  key: string;
  value: string;
  in: "header" | "query";
} & OAuthFields;

/** What resolution needs. Enabled query parameters live in the URL itself. */
export type RequestSpec = { method: HttpMethod; url: string; headers: KeyValue[]; body: RequestBody; auth: RequestAuth };

export const emptyBody = (): RequestBody => ({ mode: "none", text: "", form: [], query: "", variables: "" });
export const emptyAuth = (): RequestAuth => ({ type: "none", token: "", username: "", password: "", key: "", value: "", in: "header", ...emptyOAuth() });

// ---------------------------------------------------------------------------
// Variables: {{name}}

const VARIABLE = /\{\{\s*([^{}\s]+)\s*\}\}/g;

export type VariableLookup = (name: string) => string | undefined;

/** Postman-style dynamic values, fresh on every send. */
export function dynamicVariable(name: string): string | undefined {
  switch (name) {
    case "$timestamp":
      return String(Math.floor(Date.now() / 1000));
    case "$isoTimestamp":
      return new Date().toISOString();
    case "$randomUUID":
    case "$guid":
      return crypto.randomUUID();
    case "$randomInt":
      return String(Math.floor(Math.random() * 1001));
    default:
      return undefined;
  }
}

/**
 * Replace every {{name}} in one pass. Values are not substituted again, so a
 * value that happens to contain braces is sent as written. Unknown names stay
 * as they are and are reported, so the UI can point at them.
 */
export function substituteVariables(text: string, lookup: VariableLookup): { text: string; missing: string[] } {
  const missing = new Set<string>();
  const out = text.replace(VARIABLE, (whole, name: string) => {
    const value = lookup(name) ?? dynamicVariable(name);
    if (value === undefined) {
      missing.add(name);
      return whole;
    }
    return value;
  });
  return { text: out, missing: [...missing] };
}

/** Text split into plain runs and {{variable}} runs, for highlighting. */
export function splitVariables(text: string): Array<{ text: string; name?: string }> {
  const parts: Array<{ text: string; name?: string }> = [];
  let last = 0;
  for (const match of text.matchAll(VARIABLE)) {
    if (match.index > last) parts.push({ text: text.slice(last, match.index) });
    parts.push({ text: match[0], name: match[1]! });
    last = match.index + match[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last) });
  return parts;
}

export const isDynamicVariable = (name: string) => dynamicVariable(name) !== undefined;

// ---------------------------------------------------------------------------
// Query string <-> parameter rows (kept raw: {{vars}} and encoding stay as typed)

function splitUrl(url: string): { base: string; query: string | null; hash: string } {
  const hashAt = url.indexOf("#");
  const hash = hashAt === -1 ? "" : url.slice(hashAt);
  const rest = hashAt === -1 ? url : url.slice(0, hashAt);
  const q = rest.indexOf("?");
  return q === -1 ? { base: rest, query: null, hash } : { base: rest.slice(0, q), query: rest.slice(q + 1), hash };
}

export function parseQuery(url: string): KeyValue[] {
  const { query } = splitUrl(url);
  if (!query) return [];
  return query
    .split("&")
    .filter((pair) => pair !== "")
    .map((pair) => {
      const eq = pair.indexOf("=");
      return eq === -1 ? { key: pair, value: "", enabled: true } : { key: pair.slice(0, eq), value: pair.slice(eq + 1), enabled: true };
    });
}

/** The URL with its query replaced by the enabled rows. */
export function withQuery(url: string, params: KeyValue[]): string {
  const { base, hash } = splitUrl(url);
  const pairs = params.filter((p) => p.enabled && (p.key !== "" || p.value !== "")).map((p) => (p.value === "" && p.key !== "" ? p.key : `${p.key}=${p.value}`));
  return `${base}${pairs.length ? `?${pairs.join("&")}` : ""}${hash}`;
}

function appendQuery(url: string, key: string, value: string): string {
  const { base, query, hash } = splitUrl(url);
  const pair = `${encodeURIComponent(key)}=${encodeURIComponent(value)}`;
  return `${base}?${query ? `${query}&` : ""}${pair}${hash}`;
}

// ---------------------------------------------------------------------------
// Resolution: model + variables -> the request the API sends

export function base64Utf8(text: string): string {
  let binary = "";
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export type ResolvedRequest = {
  input: HttpSendInput;
  /** A multipart body's parts: `input` has no body then, and no Content-Type for it, as both need the files and a boundary. */
  parts: FormPart[] | null;
  /** Variables that had no value (left as {{name}}). */
  missing: string[];
  /** Reasons the request can't be sent as it is. */
  problems: string[];
};

/** `oauth`: the token this person has for it (oauth.ts), when its auth is OAuth 2.0. */
export function resolveRequest(spec: RequestSpec, lookup: VariableLookup, oauth?: Pick<OAuthToken, "access" | "type"> | null): ResolvedRequest {
  const missing = new Set<string>();
  const problems: string[] = [];
  const sub = (text: string) => {
    const result = substituteVariables(text, lookup);
    for (const name of result.missing) missing.add(name);
    return result.text;
  };

  let url = sub(spec.url).trim();
  // Like Postman and curl: a bare host means http.
  if (url && !/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) url = `http://${url}`;

  const headers: HttpHeaderInput[] = [];
  const setHeader = (name: string, value: string) => {
    const lower = name.toLowerCase();
    for (let i = headers.length - 1; i >= 0; i--) if (headers[i]!.name.toLowerCase() === lower) headers.splice(i, 1);
    headers.push({ name, value });
  };
  for (const row of spec.headers) {
    const name = sub(row.key).trim();
    if (row.enabled && name) headers.push({ name, value: sub(row.value) });
  }

  // The Auth tab owns its header: it replaces one typed by hand.
  const { auth } = spec;
  if (auth.type === "bearer") setHeader("Authorization", `Bearer ${sub(auth.token).trim()}`);
  if (auth.type === "basic") setHeader("Authorization", `Basic ${base64Utf8(`${sub(auth.username)}:${sub(auth.password)}`)}`);
  if (auth.type === "oauth2") {
    if (oauth) setHeader("Authorization", `${oauth.type} ${oauth.access}`);
    else problems.push("This request needs a token. Get one in the Auth tab.");
  }
  if (auth.type === "apiKey") {
    const key = sub(auth.key).trim();
    if (!key) problems.push("The API key has no name. Add one in the Auth tab.");
    else if (auth.in === "query") url = appendQuery(url, key, sub(auth.value));
    else setHeader(key, sub(auth.value));
  }

  let body: string | null = null;
  let parts: FormPart[] | null = null;
  let contentType = "";
  const { body: b } = spec;
  if (spec.method !== "HEAD" && b.mode === "multipart") {
    parts = [];
    for (const field of b.form) {
      const name = field.enabled ? sub(field.key) : "";
      if (!name) continue;
      const type = sub(field.contentType ?? "").trim();
      const typed = type && { contentType: type };
      if (field.kind !== "file") parts.push({ name, value: sub(field.value), ...typed });
      else if (field.fileName) parts.push({ name, file: { rowId: field.id, fileId: field.fileId, fileName: field.fileName }, ...typed });
      else problems.push(`Choose a file for "${name}", or turn that field off.`);
    }
    // The boundary is made when it's sent, so a multipart type typed by hand (copied from docs, say) could only be wrong. Another type is somebody testing what happens.
    for (let i = headers.length - 1; i >= 0; i--) if (headers[i]!.name.toLowerCase() === "content-type" && /^\s*multipart\//i.test(headers[i]!.value)) headers.splice(i, 1);
  } else if (spec.method !== "HEAD" && b.mode !== "none") {
    if (b.mode === "json" || b.mode === "text") {
      body = sub(b.text);
      contentType = b.mode === "json" ? "application/json" : "text/plain; charset=utf-8";
    } else if (b.mode === "form") {
      const form = new URLSearchParams();
      for (const field of b.form) if (field.enabled && field.key && field.kind !== "file") form.append(sub(field.key), sub(field.value));
      body = form.toString();
      contentType = "application/x-www-form-urlencoded";
    } else {
      const variables = sub(b.variables).trim();
      let parsed: unknown;
      if (variables) {
        try {
          parsed = JSON.parse(variables);
        } catch {
          problems.push("The GraphQL variables aren't valid JSON.");
        }
      }
      body = JSON.stringify({ query: sub(b.query), ...(parsed !== undefined && { variables: parsed }) });
      contentType = "application/json";
    }
  }
  if (body !== null && !headers.some((h) => h.name.toLowerCase() === "content-type")) headers.push({ name: "Content-Type", value: contentType });

  return { input: { method: spec.method, url, headers, body }, parts, missing: [...missing], problems };
}
