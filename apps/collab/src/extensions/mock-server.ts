/**
 * API Studio's mock server (workspace-model: api-mock.ts): which saved example answers a call, for the API, which anyone with the room's mock address asks.
 * Read from what's saved, so nothing is opened for editing. The token is checked here, beside what it opens: whatever is wrong, the answer is the same.
 * What looks like a key is taken out here too, once for all the calls that come together.
 * Turning it on or off is noticed too, for the organisation's log.
 */
import { verifyServiceToken } from "@codechatter/auth/service-token";
import { dynamicVariable, isKeyInPath, MockCall, MockLink, mockSubject, redactSecrets, type MockAnswer, type MockExample } from "@codechatter/contracts";
import type { DbHandle } from "@codechatter/db";
import { parseDocName, roomDocName } from "@codechatter/workspace-model";
import { mockAnswer, mockRoutesOf, mockTokenOf, mockWaitOf, type MockRoute } from "@codechatter/workspace-model/api-mock";
import type { Extension } from "@hocuspocus/server";
import type { Redis } from "ioredis";
import { createHash, timingSafeEqual } from "node:crypto";
import * as Y from "yjs";

import { personOf } from "./automation-events.js";
import { hasForwardingHeaders } from "./metrics.js";
import { queueRoomAudit } from "./page-publishing.js";
import { loadInto } from "./persistence.js";

const PATH = /^\/internal\/rooms\/([^/]+)\/mock\/([^/?]+)\?(.*)$/;

/** A page asks for several things at once, and those are read once. */
export const REMEMBERED_MS = 5_000;
const REMEMBERED = 50;

type Mock = { token: string | null; routes: MockRoute[]; /** How long every answer waits. */ waitMs: number };

const digest = (text: string) => createHash("sha256").update(text).digest();

/** Reads rooms' saved requests, for a moment each. */
export function rememberedMocks(load: (roomId: string) => Promise<Mock>): (roomId: string) => Promise<Mock> {
  const reading = new Map<string, Promise<Mock>>();
  return (roomId) => {
    const known = reading.get(roomId);
    if (known) return known;
    const read = load(roomId);
    reading.set(roomId, read);
    // The oldest is first.
    if (reading.size > REMEMBERED) reading.delete(reading.keys().next().value!);
    const forget = () => void (reading.get(roomId) === read && reading.delete(roomId));
    read.then(() => setTimeout(forget, REMEMBERED_MS).unref(), forget);
    return read;
  };
}

async function saved(handle: DbHandle, roomId: string): Promise<Mock> {
  const doc = new Y.Doc();
  try {
    await loadInto(handle, doc, roomDocName(roomId, "api"));
    const token = mockTokenOf(doc);
    return { token, routes: token ? mockRoutesOf(doc) : [], waitMs: mockWaitOf(doc) };
  } finally {
    doc.destroy();
  }
}

const cleaned = new WeakMap<MockExample, MockExample>();
function withoutKeys(example: MockExample): MockExample {
  const known = cleaned.get(example);
  if (known) return known;
  const clean = { ...example, name: redactSecrets(example.name), headers: example.headers.map(([name, value]): [string, string] => [name, redactSecrets(value)]), body: example.base64 ? example.body : redactSecrets(example.body) };
  cleaned.set(example, clean);
  return clean;
}

/** An address can be a key by itself (a webhook's, a bot's), and people name requests as they like. */
const pathShown = (path: string) => redactSecrets(path).split("/").map((piece) => (!piece.includes("{{") && isKeyInPath(piece) ? "[hidden]" : piece)).join("/");

/** What the room's mock server says to a stranger. */
export function answerTo({ routes, waitMs }: Pick<Mock, "routes" | "waitMs">, call: MockCall): MockAnswer {
  const answer = mockAnswer(routes, call, { made: dynamicVariable, shown: withoutKeys });
  if (answer.kind === "unknown") return { ...answer, known: answer.known.map(pathShown) };
  if (answer.kind === "wrong-method") return answer;
  const request = redactSecrets(answer.request);
  if (answer.kind === "other-examples") return { ...answer, request, has: answer.has.map(redactSecrets) };
  return answer.kind === "example" ? { ...answer, request, example: { ...answer.example, waitMs: Math.max(waitMs, answer.example.waitMs) } } : { ...answer, request };
}

/** Calls back when a person turns it on or off; returns how to stop. */
export function watchMockServer(doc: Y.Doc, onChange: (on: boolean, by: string) => void): () => void {
  const settings = doc.getMap("settings");
  let before = Boolean(mockTokenOf(doc));
  const changed = (_event: Y.YMapEvent<unknown>, transaction: Y.Transaction) => {
    const now = Boolean(mockTokenOf(doc));
    if (now === before) return;
    before = now;
    const who = personOf(transaction.origin);
    if (who) onChange(now, who.id);
  };
  settings.observe(changed);
  return () => settings.unobserve(changed);
}

export function mockServerExtension(handle: DbHandle, secret: string, redis: Pick<Redis, "rpush" | "ltrim">): Extension {
  const mockOf = rememberedMocks((roomId) => saved(handle, roomId));
  return {
    extensionName: "mock-server",
    async afterLoadDocument({ documentName, document }) {
      const parsed = parseDocName(documentName);
      if (parsed?.kind !== "api") return;
      const stop = watchMockServer(document, (on, by) => {
        const examples = mockRoutesOf(document).filter(({ example }) => example).length;
        queueRoomAudit(redis, { room: parsed.roomId, action: on ? "mock.on" : "mock.off", by, data: { examples } });
      });
      document.on("destroy", stop);
    },
    async onRequest({ request, response }) {
      const [, roomId, token, asked] = PATH.exec(request.url ?? "") ?? [];
      if (!roomId) return;
      const link = MockLink.safeParse({ roomId, token });
      const call = MockCall.safeParse(Object.fromEntries(new URLSearchParams(asked)));
      const claims = verifyServiceToken(secret, /^Bearer (.+)$/.exec(request.headers.authorization ?? "")?.[1], "collab");
      const allowed = request.method === "GET" && !hasForwardingHeaders(request) && link.success && call.success && claims?.sub === mockSubject(link.data.roomId);
      try {
        const mock = allowed ? await mockOf(link.data.roomId) : null;
        const open = mock?.token && timingSafeEqual(digest(mock.token), digest(token!));
        const answer = open ? answerTo(mock, call.data!) : null;
        response.writeHead(answer ? 200 : 404, { "Content-Type": "application/json", "Cache-Control": "no-store" }).end(JSON.stringify(answer));
      } catch (error) {
        console.error("[collab] a room's mock server couldn't be read", error);
        response.writeHead(500, { "Content-Type": "application/json" }).end("null");
      }
      // As in metrics.ts: an empty rejection says that it's been answered.
      return Promise.reject();
    },
  };
}
