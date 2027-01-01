/**
 * What a room's mock server sends (mock-server.ts). It's on the app's own address and anyone in the room can write what it says, so nothing it sends can
 * run as a page or a script of ours, send someone elsewhere, or set a cookie. Collab has already taken out what looks like a key.
 */
import { MOCK_ASKS, type MockAnswer, type MockExample } from "@codechatter/contracts";

export type MockResponse = { status: number; headers: Record<string, string>; body: string | Buffer; /** Before it's sent, so that a page's loading state can be seen. */ waitMs?: number };

const HEADERS = new Set(["allow", "content-language", "etag", "last-modified", "ratelimit", "ratelimit-limit", "ratelimit-policy", "ratelimit-remaining", "ratelimit-reset", "retry-after", "warning"]);
/** These say what a proxy or a browser does with the answer, or are ours. */
const NOT_THESE = /^x-(?:accel-|cc-|content-|dns-|download-|forwarded-|frame-|mock-|permitted-|powered-|robots-|sendfile|ua-|webkit-|xss-)/;
/** The next page, as GitHub gives it. Any other link can have a browser connect somewhere. */
const PAGES = /^<[^<>]*>\s*;\s*rel="?(?:next|prev|previous|first|last|self)"?$/;
const NAME = /^[a-z][a-z0-9-]{0,63}$/;
const VALUE = /^[\x20-\x7e]{0,2048}$/;
/** With no body, whatever was saved. */
const EMPTY = new Set([204, 205, 304]);

const TEXT = /^(?:text\/(?:plain|csv|tab-separated-values|markdown|calendar|vcard|event-stream|xml|yaml)|application\/(?:json|ld\+json|x-ndjson|jsonl|xml|yaml|x-yaml|x-www-form-urlencoded|[\w.-]+\+(?:json|xml|yaml))|image\/svg\+xml)$/;
const FILE = /^(?:(?:image|audio|video|font)\/[\w.+-]+|application\/(?:pdf|zip|gzip|octet-stream))$/;

/** A page, a script and a stylesheet are sent as plain text: the app's own pages could load them from here. */
function typeOf(given: string, { body, base64 }: Pick<MockExample, "body" | "base64">): string {
  const [type = ""] = given.toLowerCase().split(";");
  const plain = type.trim();
  if (base64) return FILE.test(plain) ? plain : "application/octet-stream";
  if (TEXT.test(plain) && plain !== "application/xhtml+xml") return `${plain}; charset=utf-8`;
  return !plain && /^\s*[[{]/.test(body) ? "application/json; charset=utf-8" : "text/plain; charset=utf-8";
}

/** A name as a header can have it. Cutting one can leave half of an emoji, which has no encoding. */
const inHeader = (name: string) => encodeURIComponent(name.slice(0, 200).replace(/\p{Cs}/gu, ""));

function example({ name: called, status, headers, body, base64, waitMs }: MockExample, request: string): MockResponse {
  const out: Record<string, string> = {};
  let type = "";
  for (const [given, value] of headers) {
    const name = given.trim().toLowerCase();
    if (name === "content-type") type = value;
    // Where something new is. Any other Location is a way from our address to someone else's.
    const allowed = HEADERS.has(name) || (name === "location" && status === 201) || (name === "link" && value.split(/,\s*(?=<)/).every((link) => PAGES.test(link.trim()))) || (name.startsWith("x-") && !NOT_THESE.test(name));
    if (allowed && NAME.test(name) && VALUE.test(value)) out[name] = value;
  }
  const names = Object.keys(out);
  const empty = EMPTY.has(status);
  return {
    status,
    headers: {
      ...out,
      ...(!empty && { "content-type": typeOf(type, { body, base64 }) }),
      // Which saved request this is, and which of its examples, for whoever wonders why.
      "x-mock-request": inHeader(request),
      "x-mock-example": inHeader(called),
      // A page elsewhere can read only the headers that are named.
      "access-control-expose-headers": [...names, "x-mock-request", "x-mock-example"].join(", "),
    },
    body: empty ? "" : base64 ? Buffer.from(body, "base64") : body,
    ...(waitMs > 0 && { waitMs }),
  };
}

/** What went wrong, for the developer who reads it in the browser's network panel. */
export const mockProblem = (status: number, error: string, more: Record<string, unknown> = {}, headers: Record<string, string> = {}): MockResponse => ({
  status,
  headers: { ...headers, "content-type": "application/json; charset=utf-8" },
  body: `${JSON.stringify({ error, ...more }, null, 2)}\n`,
});

export const CLOSED = mockProblem(404, "There's no mock server at this address. If there was one, it was turned off: API Studio in the room has its address while it's on.");

export function mockResponse(answer: MockAnswer, call: { method: string; path: string }): MockResponse {
  switch (answer.kind) {
    case "example":
      return example(answer.example, answer.request);
    case "no-example":
      return mockProblem(404, `“${answer.request}” has no example response yet. In API Studio, write one under its Example, or send it and choose Save example.`);
    case "other-examples":
      return mockProblem(404, `“${answer.request}” has no such example. ${MOCK_ASKS.code} asks for one by its status, and ${MOCK_ASKS.name} by its name.`, { examples: answer.has });
    case "too-large":
      return mockProblem(500, `The example of “${answer.request}” is too large to send. An example can have 400,000 characters, and a million once its {{variables}} are filled in.`);
    case "wrong-method":
      return mockProblem(405, `No saved request is ${call.method} ${call.path}. At this path there's ${answer.allow.join(", ")}.`, {}, { allow: answer.allow.join(", ") });
    case "unknown":
      return mockProblem(404, `No saved request is ${call.method} ${call.path}.`, { requests: answer.known });
  }
}
