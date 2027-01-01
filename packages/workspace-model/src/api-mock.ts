/**
 * API Studio's mock server: which saved request's example answers a call, so that a frontend can be started before its backend. A request's own address
 * says what it answers: `{{baseUrl}}/pets/{{petId}}` is /pets/ and anything. What a call has in a {{variable}}'s place is filled in where the example has it.
 */
import type * as Y from "yjs";

import { randomToken } from "./docs/pages-model.js";
import { byFolder, DEEPEST, examplesOf, pieces, sentExample, type SavedNode } from "./postman.js";

export { examplesOf, MOST_EXAMPLES, newExampleKey, sentExample } from "./postman.js";

/** What opens the room's mock server, or null when it's off. `doc` is the room's document of saved requests. */
export const mockTokenOf = (doc: Y.Doc): string | null => str(doc.getMap("settings").get("mockToken")) || null;

/** Off and on again makes a new address. */
export function setMockServer(doc: Y.Doc, on: boolean): void {
  if (Boolean(mockTokenOf(doc)) === on) return;
  if (on) doc.getMap("settings").set("mockToken", randomToken());
  else doc.getMap("settings").delete("mockToken");
}

/** A call waits at most this long for its answer, so that a page's loading state can be looked at. */
export const MOCK_LONGEST_WAIT_MS = 10_000;
const waitOf = (value: unknown): number => (typeof value === "number" && value > 0 ? Math.min(Math.round(value), MOCK_LONGEST_WAIT_MS) : 0);

/** How long every answer waits. An example can have a longer wait of its own. */
export const mockWaitOf = (doc: Y.Doc): number => waitOf(doc.getMap("settings").get("mockWaitMs"));

export function setMockWait(doc: Y.Doc, ms: number): void {
  const wait = waitOf(ms);
  if (wait) doc.getMap("settings").set("mockWaitMs", wait);
  else doc.getMap("settings").delete("mockWaitMs");
}

/** What the document has now. */
export const mockRoutesOf = (doc: Y.Doc): MockRoute[] => mockRoutes(doc.getMap("nodes").toJSON() as Record<string, SavedNode>);

export type MockExample = { name: string; status: number; headers: Array<[string, string]>; body: string; base64: boolean; waitMs: number };
/** `path` is as it's written in the request, {{variables}} and all, without what comes before it. */
export type MockRoute = { id: string; name: string; method: string; path: string; /** `path`, cut at its slashes. */ pieces: string[]; query: Array<[string, string]>; /** The one that answers, unless a call asks for another. */ example: MockExample | null; examples: MockExample[] };
/** `code` and `name` ask for another of a request's examples than the one that answers: an error, for a test of what the frontend does then. */
export type MockCall = { method: string; path: string; query: string; code?: string; name?: string };
export type MockAnswer =
  | { kind: "example"; request: string; example: MockExample }
  /** The request is there, but nobody has saved an example for it. */
  | { kind: "no-example"; request: string }
  /** It has examples, but not the one that was asked for. */
  | { kind: "other-examples"; request: string; has: string[] }
  /** It's past MOCK_LARGEST_BODY, or MOCK_LARGEST_ANSWER once it's filled in. */
  | { kind: "too-large"; request: string }
  | { kind: "wrong-method"; allow: string[] }
  | { kind: "unknown"; known: string[] };

/** Anyone can call, so what one call can cost has an end. In characters: what's saved, and what's sent. */
export const MOCK_LARGEST_BODY = 400_000;
export const MOCK_LARGEST_ANSWER = 1_000_000;
const MOST_ROUTES = 2_000;
const LONGEST_PATH = 4_096;
const LONGEST_NAME = 100;
const MOST_HEADERS = 50;
/** What a 404 lists of what there is. */
const MOST_KNOWN = 50;
const ONE = /\{\{\s*([^{}\s]+)\s*\}\}/;
const EACH = new RegExp(ONE, "g");

const str = (value: unknown) => (typeof value === "string" ? value : "");

function decoded(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** The address's path, in pieces. What the frontend is given in place of the server's address stands for all that's before it. */
function pathPieces(address: string): string[] {
  const [base = ""] = address.trim().split(/[?#]/, 1);
  const [server = "", ...path] = pieces(base.replace(/^[a-z][a-z0-9+.-]*:\/\//i, ""), "/");
  // {{baseUrl}}pets, where the variable's value ends with the slash.
  const joined = /^\{\{[^{}]*\}\}([\w-]+)$/.exec(server)?.[1];
  return trimmed(joined ? [joined, ...path] : path);
}

/** /pets/ is /pets. */
function trimmed(path: string[]): string[] {
  let end = path.length;
  while (end > 0 && path[end - 1] === "") end -= 1;
  return path.slice(0, end);
}

const queryOf = (address: string): Array<[string, string]> => {
  const [beforeHash = ""] = address.split("#", 1);
  const at = beforeHash.indexOf("?");
  return at < 0 ? [] : beforeHash.slice(at + 1).split("&").filter(Boolean).map((pair) => {
    const [name = "", ...value] = pair.split("=");
    const plain = (text: string) => decoded(text.replaceAll("+", " "));
    return [plain(name), plain(value.join("="))];
  });
};

/** What was saved with a request, as a response can be made from it. Null when there's none, or it isn't one. */
export function readExample(saved: unknown): MockExample | null {
  if (saved === null || typeof saved !== "object") return null;
  const { name, status, statusText, headers, body, bodyEncoding, waitMs } = saved as Record<string, unknown>;
  if (!Number.isInteger(status) || (status as number) < 200 || (status as number) > 599) return null;
  const pairs = (Array.isArray(headers) ? headers : []).filter((pair): pair is [string, string] => Array.isArray(pair) && typeof pair[0] === "string" && typeof pair[1] === "string");
  return { name: (str(name).trim() || str(statusText).trim() || String(status)).slice(0, LONGEST_NAME), status: status as number, headers: pairs, body: str(body), base64: bodyEncoding === "base64", waitMs: waitOf(waitMs) };
}

/** Every request that a mock server could answer, in the collection's order. `nodes` is the document's map of requests and folders. */
export function mockRoutes(nodes: Readonly<Record<string, SavedNode>>): MockRoute[] {
  const children = byFolder(nodes);
  const under = (parent: string | null, depth: number): MockRoute[] =>
    depth > DEEPEST
      ? []
      : (children.get(parent) ?? []).flatMap(([id, node]) => {
          if (node.kind === "folder") return under(id, depth + 1);
          const url = str(node.url);
          if (node.protocol === "ws" || !url.trim() || url.length > LONGEST_PATH) return [];
          const path = pathPieces(url);
          const examples = examplesOf(node).flatMap(({ key, saved }) => {
            const example = readExample(saved);
            return example ? [{ key, example }] : [];
          });
          return [{ id, name: str(node.name) || "Request", method: str(node.method).toUpperCase() || "GET", path: `/${path.join("/")}`, pieces: path, query: queryOf(url), example: sentExample(node, examples)?.example ?? null, examples: examples.map(({ example }) => example) }];
        });
  return under(null, 0).slice(0, MOST_ROUTES);
}

/**
 * Whether one piece of a path (or a parameter's value) is what's written, with anything in a {{variable}}'s place: 2 when it's written out, 1 when part of it
 * is, 0 when it's all a variable, and null when it's something else. Looks for the written parts one after the other, so no pattern can take long.
 */
function fits(written: string, value: string, found: Map<string, string>): 0 | 1 | 2 | null {
  const parts = written.split(/(\{\{[^{}]*\}\})/);
  if (parts.length === 1) return decoded(written) === value ? 2 : null;
  if (!value) return null;
  let at = 0;
  for (let i = 0; i < parts.length; i += 2) {
    const literal = decoded(parts[i]!);
    const last = i === parts.length - 1;
    let from = value.indexOf(literal, at);
    if (i === 0 && !value.startsWith(literal)) from = -1;
    if (last) from = value.endsWith(literal) && value.length - literal.length >= at ? value.length - literal.length : -1;
    if (from < 0) return null;
    const name = i > 0 && ONE.exec(parts[i - 1]!)?.[1];
    if (name) found.set(name, value.slice(at, from));
    at = from + literal.length;
  }
  return parts.some((part, i) => i % 2 === 0 && part) ? 1 : 0;
}

type Match = { route: MockRoute; path: number[]; query: number; found: Map<string, string> };

function matching(route: MockRoute, path: string[], query: URLSearchParams): Match | null {
  if (route.pieces.length !== path.length) return null;
  const found = new Map<string, string>();
  const scores: number[] = [];
  for (const [i, piece] of route.pieces.entries()) {
    const score = fits(piece, path[i]!, found);
    if (score === null) return null;
    scores.push(score);
  }
  // A parameter that's missing or different doesn't rule the request out: it's only a worse match.
  let points = 0;
  for (const [name, value] of route.query) {
    const given = query.get(name);
    const score = given === null ? null : fits(value, given, found);
    points += score === null ? -1 : 1 + score;
  }
  return { route, path: scores, query: points, found };
}

/** Best first. What's written out beats a variable, from the left; then one that has an example; then its parameters. Otherwise the collection's order stays. */
function better(a: Match, b: Match): number {
  for (const [i, score] of a.path.entries()) if (score !== b.path[i]) return b.path[i]! - score;
  return Number(Boolean(b.route.example)) - Number(Boolean(a.route.example)) || b.query - a.query;
}

/** 7, true or null, which JSON has without quotes. Not a list or an object: a call can't add those to an example. */
const isPlain = (text: string) => /^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)$/.test(text);

/** Whether what follows `text` is inside a JSON string, going through it once. */
function inString(text: string, inside: boolean): boolean {
  let now = inside;
  for (let i = 0; i < text.length; i += 1) {
    if (now && text[i] === "\\") i += 1;
    else if (text[i] === '"') now = !now;
  }
  return now;
}

/**
 * `made` is for names that no call has, such as {{$guid}}. Unknown names stay as they are. In JSON, what's inside a string is written as JSON writes it; by
 * itself, 7 is a number and Rex is a string. Null when it's more than `room` characters: a short example can have the same {{name}} many times.
 */
function filled(text: string, json: boolean, found: ReadonlyMap<string, string>, made: (name: string) => string | undefined, room: number): string | null {
  const out: string[] = [];
  let left = room;
  const add = (part: string) => {
    left -= part.length;
    out.push(part);
    return left >= 0;
  };
  let at = 0;
  let inside = false;
  for (const match of text.matchAll(EACH)) {
    const before = text.slice(at, match.index);
    if (json) inside = inString(before, inside);
    const given = found.get(match[1]!) ?? made(match[1]!);
    const written = given === undefined ? match[0] : !json || (!inside && isPlain(given)) ? given : inside ? JSON.stringify(given).slice(1, -1) : JSON.stringify(given);
    if (!add(before) || !add(written)) return null;
    at = match.index + match[0].length;
  }
  return add(text.slice(at)) ? out.join("") : null;
}

const sameName = (one: string, other: string) => one.toLowerCase() === other.trim().toLowerCase();

/** `made` gives a value for a name that no call has, such as {{$guid}}. `shown` is what may be seen of an example, before anything is filled in. */
type Ways = { made?: (name: string) => string | undefined; shown?: (example: MockExample) => MockExample };

export function mockAnswer(routes: readonly MockRoute[], call: MockCall, { made = () => undefined, shown = (example) => example }: Ways = {}): MockAnswer {
  const path = trimmed(call.path.split("/").slice(1).map(decoded));
  const query = new URLSearchParams(call.query);
  const here = routes.map((route) => matching(route, path, query)).filter((match): match is Match => match !== null);
  if (here.length === 0) return { kind: "unknown", known: [...new Set(routes.filter(({ example }) => example).map(({ method, path }) => `${method} ${path}`))].slice(0, MOST_KNOWN) };
  // HEAD is GET without its body, unless there's a request for it.
  const by = (method: string) => here.filter(({ route }) => route.method === method).sort(better)[0];
  const best = by(call.method) ?? (call.method === "HEAD" ? by("GET") : undefined);
  if (!best) return { kind: "wrong-method", allow: [...new Set(here.map(({ route }) => route.method))].sort() };
  const { example: usual, examples, name } = best.route;
  if (!usual) return { kind: "no-example", request: name };
  const saved = call.code === undefined && call.name === undefined ? usual : examples.find((one) => (call.code === undefined || String(one.status) === call.code.trim()) && (call.name === undefined || sameName(one.name, call.name)));
  if (!saved) return { kind: "other-examples", request: name, has: examples.map((one) => `${one.status} ${one.name}`) };
  if (saved.body.length > MOCK_LARGEST_BODY) return { kind: "too-large", request: name };
  const example = shown(saved);
  const type = example.headers.find(([header]) => /^content-type$/i.test(header))?.[1] ?? "";
  const json = /[/+]json\b/i.test(type) || (!type && /^\s*[[{]/.test(example.body));
  const body = example.base64 ? example.body : filled(example.body, json, best.found, made, MOCK_LARGEST_ANSWER);
  if (body === null) return { kind: "too-large", request: name };
  const headers = example.headers.slice(0, MOST_HEADERS).flatMap(([header, text]): Array<[string, string]> => {
    const value = filled(text, false, best.found, made, LONGEST_PATH);
    return value === null ? [] : [[header, value]];
  });
  return { kind: "example", request: name, example: { ...example, headers, body } };
}
