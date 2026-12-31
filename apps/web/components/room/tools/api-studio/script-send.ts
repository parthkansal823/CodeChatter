/**
 * pm.sendRequest in API Studio's scripts, as Postman has it. The script itself has no network: it asks the page (script-sandbox.ts), and the page sends
 * the request as it does any other, through the API and its rules, with this person's cookie jar. Every one is listed in the console by the page, so a
 * script can't send something nobody sees.
 */
import { emptyAuth, emptyBody, HTTP_METHODS, HttpSendInput, resolveRequest, type FormPart, type HttpMethod, type HttpSendResult, type KeyValue, type RequestAuth, type RequestBody, type RequestSpec, type VariableLookup } from "@codechatter/contracts";

import { applySetCookies, requestCookies, type StudioCookie } from "./cookies";
import { scriptResponseOf, type ScriptLog, type ScriptResponse } from "./scripts";

export const MOST_SENDS = 10;
/** The API gives up on a request after 30 seconds; this is for an answer that never comes from the API itself. */
const SEND_MS = 40_000;

/** What the script gets back: the response, with the cookie jar as it is now, or why there isn't one. */
export type ScriptAnswer = { response: ScriptResponse; cookieJar: StudioCookie[] } | { error: string };

type Obj = Record<string, unknown>;
const record = (value: unknown): Obj | null => (value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Obj) : null);
const text = (value: unknown): string => (value === null || value === undefined ? "" : typeof value === "object" ? JSON.stringify(value) : String(value));

/** Postman's lists of { key, value }, or an object of names and values. What's `disabled` is left out. */
function rows(value: unknown): KeyValue[] {
  if (typeof value === "string")
    return value.split(/\r?\n/).flatMap((line) => {
      const at = line.indexOf(":");
      return at > 0 ? [{ key: line.slice(0, at).trim(), value: line.slice(at + 1).trim(), enabled: true }] : [];
    });
  if (Array.isArray(value)) return value.flatMap((item) => (typeof item === "string" ? rows(item) : record(item)?.key !== undefined && !record(item)!.disabled ? [{ key: text(record(item)!.key), value: text(record(item)!.value), enabled: true }] : []));
  return Object.entries(record(value) ?? {}).map(([key, each]) => ({ key, value: text(each), enabled: true }));
}

function urlOf(value: unknown): string {
  if (typeof value === "string") return value;
  const url = record(value);
  if (!url) return "";
  if (typeof url.raw === "string") return url.raw;
  const joined = (part: unknown, by: string) => (Array.isArray(part) ? part.map(text).join(by) : text(part));
  const query = rows(url.query).map(({ key, value: each }) => `${key}=${each}`).join("&");
  const host = joined(url.host, ".");
  return host ? `${text(url.protocol).replace(/:?(\/\/)?$/, "") || "http"}://${host}${url.port ? `:${text(url.port)}` : ""}/${joined(url.path, "/").replace(/^\//, "")}${query ? `?${query}` : ""}` : "";
}

function bodyOf(value: unknown): RequestBody {
  const body = emptyBody();
  if (value === null || value === undefined || value === "") return body;
  if (typeof value === "string") return { ...body, mode: "text", text: value };
  const given = record(value) ?? {};
  const mode = typeof given.mode === "string" ? given.mode : "raw";
  if (mode === "raw") {
    const language = record(record(given.options)?.raw)?.language;
    return { ...body, mode: language === "json" || typeof given.raw === "object" ? "json" : "text", text: text(given.raw) };
  }
  if (mode === "urlencoded") {
    const form = typeof given.urlencoded === "string" ? [...new URLSearchParams(given.urlencoded)].map(([key, each]) => ({ key, value: each, enabled: true })) : rows(given.urlencoded);
    return { ...body, mode: "form", form };
  }
  if (mode === "formdata") {
    if (Array.isArray(given.formdata) && given.formdata.some((field) => record(field)?.type === "file")) throw new Error("A script can't send files. Send that form from its own request.");
    return { ...body, mode: "multipart", form: rows(given.formdata) };
  }
  if (mode === "graphql") {
    const graphql = record(given.graphql) ?? {};
    return { ...body, mode: "graphql", query: text(graphql.query), variables: text(graphql.variables) };
  }
  throw new Error(`A script can't send a body of mode "${mode}". Use raw, urlencoded, formdata or graphql.`);
}

function authOf(value: unknown): RequestAuth {
  const auth = emptyAuth();
  const given = record(value);
  const type = given?.type;
  if (!given || !type || type === "noauth") return auth;
  // v2.1 has a list of { key, value }, v2.0 an object.
  const fields = Object.fromEntries(rows(given[String(type)]).map((row) => [row.key, row.value]));
  if (type === "bearer") return { ...auth, type: "bearer", token: fields.token ?? "" };
  if (type === "basic") return { ...auth, type: "basic", username: fields.username ?? "", password: fields.password ?? "" };
  if (type === "apikey") return { ...auth, type: "apiKey", key: fields.key ?? "", value: fields.value ?? "", in: fields.in === "query" ? "query" : "header" };
  // Postman's scripts have the token by then: they've asked for it themselves.
  if (type === "oauth2" && fields.accessToken) return { ...auth, type: "bearer", token: fields.accessToken };
  throw new Error(`A script can't send "${String(type)}" authorization. Set its header instead.`);
}

/** What a script gave pm.sendRequest: an address, or Postman's { url, method, header, body, auth }. Throws with what's wrong with it, in plain words. */
export function readScriptRequest(raw: unknown): RequestSpec {
  const given = typeof raw === "string" ? { url: raw } : record(raw);
  const url = urlOf(given?.url).trim();
  if (!given || !url) throw new Error("pm.sendRequest needs an address: pm.sendRequest(\"https://…\"), or an object with a url.");
  const method = (text((given as Obj).method) || "GET").toUpperCase();
  if (!(HTTP_METHODS as readonly string[]).includes(method)) throw new Error(`pm.sendRequest can't send ${method}. Use ${HTTP_METHODS.join(", ")}.`);
  const { header, headers, body, auth } = given as Obj;
  return { method: method as HttpMethod, url, headers: rows(header ?? headers), body: bodyOf(body), auth: authOf(auth) };
}

export type ScriptSenderOptions = {
  lookup: VariableLookup;
  jar: { on: boolean; get: () => StudioCookie[]; set: (jar: StudioCookie[]) => void };
  /** Values never to show, as they turn up. */
  hide: (values: string[]) => void;
  send: (input: HttpSendInput, parts: FormPart[] | null, signal: AbortSignal) => Promise<HttpSendResult>;
  /** Why a send didn't happen, for the person. */
  problemFrom: (error: unknown) => string;
};

/** Sends for one run of one script, and what it sent, for the console. */
export function scriptSender({ lookup, jar, hide, send, problemFrom }: ScriptSenderOptions) {
  const logs: ScriptLog[] = [];
  let sends = 0;
  const say = (level: ScriptLog["level"], line: string) => logs.push({ level, text: line, at: Date.now() });

  async function answer(raw: unknown, signal: AbortSignal): Promise<ScriptAnswer> {
    if (++sends > MOST_SENDS) return { error: `A script can send at most ${MOST_SENDS} requests.` };
    let what = "pm.sendRequest";
    const failed = (error: string): ScriptAnswer => {
      say("warn", `${what}: ${error}`);
      return { error };
    };
    try {
      const spec = readScriptRequest(raw);
      const { input, parts, missing, problems } = resolveRequest(spec, lookup);
      what = `${input.method} ${input.url}`;
      if (missing.length) return failed(`${missing.map((name) => `{{${name}}}`).join(", ")} ${missing.length > 1 ? "have" : "has"} no value.`);
      if (problems.length) return failed(problems.join(" "));
      const chosen = requestCookies(jar.get(), input.url, input.headers, jar.on);
      hide(Object.values(chosen.cookies));
      const wire = HttpSendInput.safeParse({ ...input, headers: chosen.headers });
      if (!wire.success) return failed(wire.error.issues.map((issue) => issue.message).join(" "));
      const result = await send(wire.data, parts, AbortSignal.any([signal, AbortSignal.timeout(SEND_MS)]));
      if (!result.ok) return failed(result.message);
      const received = applySetCookies(jar.get(), result.headers, wire.data.url);
      hide(received.changes.map(({ cookie }) => cookie.value));
      if (jar.on) jar.set(received.jar);
      say("info", `${what} → ${result.status}${result.statusText ? ` ${result.statusText}` : ""}, ${result.timing.totalMs} ms`);
      return { response: scriptResponseOf(result), cookieJar: jar.get() };
    } catch (error) {
      return failed(error instanceof Error && error.constructor === Error ? error.message : problemFrom(error));
    }
  }
  return { logs, answer };
}
