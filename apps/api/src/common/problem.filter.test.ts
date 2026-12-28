import { BadRequestException, ConflictException, HttpException, Logger, type ArgumentsHost } from "@nestjs/common";
import express from "express";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { ProblemFilter, textWithNul, unreadableBody } from "./problem.filter.js";

describe("what an error becomes", () => {
  const logged = vi.spyOn(Logger.prototype, "error").mockImplementation(() => {});
  const answer = (error: unknown) => {
    logged.mockClear();
    const sent = { status: 0, type: "", body: {} as Record<string, unknown> };
    const response = { status: (code: number) => ((sent.status = code), response), type: (name: string) => ((sent.type = name), response), json: (body: Record<string, unknown>) => ((sent.body = body), response) };
    new ProblemFilter().catch(error, { switchToHttp: () => ({ getResponse: () => response, getRequest: () => ({ originalUrl: "/api/x?y=1" }) }) } as unknown as ArgumentsHost);
    return { ...sent, logged: logged.mock.calls.length };
  };

  it("is a problem in words, with what a page needs to go on", () => {
    expect(answer(new ConflictException("Somebody was first."))).toEqual({ status: 409, type: "application/problem+json", logged: 0, body: { type: "about:blank", title: "conflict", status: 409, detail: "Somebody was first.", instance: "/api/x?y=1" } });
    expect(answer(new HttpException("Only words", 418)).body).toMatchObject({ status: 418, detail: "Only words" });
    expect(answer(new BadRequestException({ message: ["One.", "Two."], errors: [{ path: "a" }], secrets: [1], code: "policy.guests" })).body).toEqual({
      type: "about:blank", title: "bad request", status: 400, detail: "One.; Two.", instance: "/api/x?y=1", errors: [{ path: "a" }], secrets: [1], code: "policy.guests",
    });
    // Only a word is a code, and something without a message still says something.
    expect(answer(new BadRequestException({ code: 5 })).body).toEqual({ type: "about:blank", title: "bad request", status: 400, detail: "Bad Request Exception", instance: "/api/x?y=1" });
    expect(answer(new HttpException("?", 499)).body.title).toBe("error");
  });

  it("says nothing of what went wrong inside, and logs it", () => {
    const broke = answer(new Error("connect ECONNREFUSED postgres://app:secret@db:5432"));
    expect(broke).toEqual({ status: 500, type: "application/problem+json", logged: 1, body: { type: "about:blank", title: "internal server error", status: 500, detail: "Something went wrong on our side.", instance: "/api/x?y=1" } });
    expect(answer("a string")).toMatchObject({ status: 500, logged: 1 });
  });

  it("is the caller's, and not logged, when what they sent couldn't be read or kept", () => {
    expect(answer(Object.assign(new Error("too large"), { statusCode: 413, expose: true }))).toMatchObject({ status: 413, logged: 0, body: { title: "payload too large" } });
    expect(answer(new Error("Failed query", { cause: Object.assign(new Error("0x00"), { code: "22021" }) }))).toMatchObject({ status: 400, logged: 0 });
  });
});

describe("text the database won't keep", () => {
  it("is found under the query that failed, and nothing else is taken for it", () => {
    const refused = Object.assign(new Error("invalid byte sequence for encoding \"UTF8\": 0x00"), { code: "22021" });
    expect(textWithNul(new Error("Failed query", { cause: refused }))?.status).toBe(400);
    expect(textWithNul(Object.assign(new Error("unsupported Unicode escape sequence"), { code: "22P05" }))?.status).toBe(400);
    expect(textWithNul(new Error("Failed query", { cause: Object.assign(new Error("duplicate key"), { code: "23505" }) }))).toBeNull();
    const circle: Error & { cause?: unknown } = new Error("a");
    circle.cause = circle;
    expect(textWithNul(circle)).toBeNull();
    expect(textWithNul("22021")).toBeNull();
  });
});

describe("a body the API can't read", () => {
  let server: Server;
  let at = "";
  let seen: ReturnType<typeof unreadableBody> = null;

  // Express's own parser, for the errors it really makes.
  beforeAll(async () => {
    const app = express();
    app.use(express.json({ limit: "1kb" }));
    app.post("/", (_request, response) => void response.sendStatus(204));
    app.use((error: unknown, _request: express.Request, response: express.Response, _next: express.NextFunction) => {
      seen = unreadableBody(error);
      response.sendStatus(seen?.status ?? 500);
    });
    await new Promise<void>((done) => (server = app.listen(0, "127.0.0.1", () => done())));
    at = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  });
  afterAll(() => void server.close());

  const send = async (body: string, headers: Record<string, string> = {}) => {
    seen = null;
    return (await fetch(at, { method: "POST", headers: { "content-type": "application/json", ...headers }, body })).status;
  };

  it("is the caller's mistake, never the server's", async () => {
    expect(await send('{"a":1}')).toBe(204);
    expect(await send(JSON.stringify("a".repeat(2000)))).toBe(413);
    expect(seen?.detail).toContain("too much");
    expect(await send("{}", { "content-encoding": "wat" })).toBe(415);
    expect(seen?.detail).toContain("encoding");
    expect(await send("{}", { "content-type": "application/json; charset=wat" })).toBe(415);
    expect(await send("{")).toBe(400);
    expect(await send("not gzip", { "content-encoding": "gzip" })).toBe(400);
  });

  it("isn't mistaken for a mistake of the server's own", () => {
    expect(unreadableBody(new Error("no"))).toBeNull();
    for (const statusCode of [200, 399, 500, "413"]) expect(unreadableBody(Object.assign(new Error("a database's"), { statusCode, expose: true })), String(statusCode)).toBeNull();
    for (const statusCode of [400, 408, 499]) expect(unreadableBody(Object.assign(new Error("cut off"), { statusCode, expose: true }))).toEqual({ status: statusCode, detail: "The API couldn't read that request." });
    expect(unreadableBody(Object.assign(new Error("a service we asked said 404"), { statusCode: 404 }))).toBeNull();
    expect(unreadableBody({ statusCode: 413, expose: true })).toBeNull();
    expect(unreadableBody(null)).toBeNull();
  });
});
