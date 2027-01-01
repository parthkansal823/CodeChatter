/**
 * A room's mock server (contracts/mock-server.ts): the example responses saved in API Studio, for any program that has its address. Nobody signs in, no
 * cookie or body is looked at, and a page on any site may read the answer. Whether the room may have anything public is asked each time, as for its
 * published pages, so a new rule of the organisation closes it.
 */
import { MOCK_ASKS, MOCK_LONGEST_ADDRESS, MockCall, MockLink } from "@codechatter/contracts";
import { Logger } from "@nestjs/common";
import type { Request, RequestHandler, Response } from "express";
import type { Redis } from "ioredis";

import { RateLimiter } from "../ai/rate-limit.js";
import type { CollabClient } from "../collab/collab.client.js";
import { addressKey, tooManyRequests } from "../common/api-limits.js";
import type { PublishedService } from "../published/published.service.js";
import { CLOSED, mockProblem, mockResponse, type MockResponse } from "./mock-response.js";
import { WaitingAnswers } from "./waiting.js";

export const MOCK_ROUTE = "/api/mock/:room/:token{/*path}";
const ADDRESS = /^\/api\/mock\/([^/?]*)\/([^/?]*)([^?]*)(?:\?([\s\S]*))?$/;

const logger = new Logger("MockServer");

/** The answer isn't a page: opened by itself, it can't run anything, load anything or send a form. */
const ALWAYS = {
  "content-security-policy": "sandbox; default-src 'none'; frame-ancestors 'none'",
  "x-content-type-options": "nosniff",
  "cross-origin-resource-policy": "cross-origin",
  "cache-control": "no-store",
  "x-robots-tag": "noindex, nofollow",
};

/** What a call asks for by a header. A name in Hindi comes percent-encoded: a header's own letters are few. */
function asked(request: Request, header: string): string | undefined {
  const given = request.headers[header];
  if (typeof given !== "string" || !given.trim()) return undefined;
  try {
    return decodeURIComponent(given).slice(0, 200);
  } catch {
    return given.slice(0, 200);
  }
}

/** Resolves after this long, or as soon as whoever asked has gone. */
const wait = (ms: number, response: Response) =>
  new Promise<void>((done) => {
    if (response.destroyed) return done();
    const over = () => {
      clearTimeout(timer);
      response.off("close", over);
      done();
    };
    const timer = setTimeout(over, ms);
    response.once("close", over);
  });

/** Cookies are never read here, so a page that sends them along may have the answer too. */
function allowEveryPage(request: Request, response: Response): void {
  const { origin } = request.headers;
  response.setHeader("Access-Control-Allow-Origin", origin ?? "*");
  if (origin) response.setHeader("Access-Control-Allow-Credentials", "true");
  response.vary("Origin");
}

export function mockServer({ redis, collab, published }: { redis: Redis; collab: Pick<CollabClient, "mock">; published: Pick<PublishedService, "pagesOf"> }): RequestHandler {
  // Whoever calls, which can be an office or a school behind one address, and all of a room's callers together.
  const callers = new RateLimiter(redis, { limit: 300, windowSeconds: 60, prefix: "mock" });
  const rooms = new RateLimiter(redis, { limit: 1500, windowSeconds: 60, prefix: "mock-room" });
  // Collab reads a room's requests before it can tell that a token is wrong, so there are few tries.
  const guesses = new RateLimiter(redis, { limit: 60, windowSeconds: 60, prefix: "mock-guess" });

  const waiting = new WaitingAnswers();

  const secondsToWait = async (who: string, roomId: string): Promise<number> => {
    const one = await callers.hit(who);
    if (!one.allowed) return one.retryAfterSeconds;
    const [wrong, all] = await Promise.all([guesses.peek(who), rooms.peek(roomId)]);
    return Math.max(wrong.resetSeconds, all.resetSeconds);
  };

  const answer = async (request: Request, response: Response): Promise<MockResponse> => {
    const [, roomId, token, path = "", query = ""] = ADDRESS.exec(request.originalUrl) ?? [];
    const link = MockLink.safeParse({ roomId, token });
    if (!link.success) return CLOSED;
    const who = addressKey(request.ip ?? "unknown");
    const seconds = await secondsToWait(who, link.data.roomId);
    if (seconds) return mockProblem(429, tooManyRequests(seconds), {}, { "retry-after": String(seconds) });
    const call = MockCall.safeParse({ method: request.method, path: path || "/", query, code: asked(request, MOCK_ASKS.code), name: asked(request, MOCK_ASKS.name) });
    if (!call.success) return mockProblem(414, `An address can have ${MOCK_LONGEST_ADDRESS.toLocaleString("en")} characters after the mock server's own.`);
    const said = (await published.pagesOf(link.data.roomId)) === "allowed" ? await collab.mock(link.data, call.data) : null;
    // Only calls that had the right address use up the room's share.
    await (said ? rooms.hit(link.data.roomId) : guesses.hit(who));
    if (!said) return CLOSED;
    const sent = mockResponse(said, call.data);
    if (!sent.waitMs) return sent;
    const done = waiting.add(link.data.roomId, Buffer.byteLength(sent.body));
    if (!done) return mockProblem(429, "Too many calls are waiting for this mock server's slow answers. Try again in a moment, or make them faster in API Studio.", {}, { "retry-after": "1" });
    await wait(sent.waitMs, response).finally(done);
    return sent;
  };

  return (request, response) => {
    allowEveryPage(request, response);
    const asks = request.headers["access-control-request-method"];
    if (request.method === "OPTIONS" && asks) {
      // The browser's own question before a call with a body or headers. It says nothing about the room.
      response.setHeader("Access-Control-Allow-Methods", /^[A-Z]{1,16}$/.test(asks) ? asks : "GET");
      const headers = request.headers["access-control-request-headers"];
      if (headers && /^[\w-]+(?:\s*,\s*[\w-]+)*$/.test(headers)) response.setHeader("Access-Control-Allow-Headers", headers);
      response.vary("Access-Control-Request-Headers");
      response.setHeader("Access-Control-Max-Age", "600");
      response.status(204).end();
      return;
    }
    answer(request, response)
      .catch((error: unknown) => {
        logger.warn(`a mock server's call failed: ${String(error)}`);
        return mockProblem(503, "The mock server can't be reached right now. Try again in a moment.", {}, { "retry-after": "5" });
      })
      .then(({ status, headers, body }) => {
        // They didn't wait for it.
        if (response.destroyed) return;
        response.writeHead(status, { ...headers, ...ALWAYS, ...(status !== 204 && status !== 304 && { "content-length": String(Buffer.byteLength(body)) }) });
        response.end(request.method === "HEAD" ? undefined : body);
      })
      .catch((error: unknown) => {
        logger.warn(`a mock server's answer wasn't sent: ${String(error)}`);
        response.destroy();
      });
  };
}
