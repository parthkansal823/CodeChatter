import { signServiceToken } from "@codechatter/auth/service-token";
import express, { json, type NextFunction, type Request, type Response } from "express";
import { request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";

import { largeBodies, ourService, signedIn, USUAL_BODY } from "./large-bodies.js";

const SECRET = "a secret long enough for the services to use between them";
const auth = { api: { getSession: async ({ headers }: { headers: Headers }) => (headers.get("cookie") ? { user: { id: headers.get("cookie") } } : null) } } as never;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let server: Server | null = null;
afterEach(() => {
  server?.closeAllConnections();
  server?.close();
});

/** A server with one route that takes large bodies, and how many of them it's reading. */
async function serve(reader: (read: express.RequestHandler) => express.RequestHandler) {
  const state = { reading: 0 };
  const app = express();
  const read = json({ limit: "5mb" });
  app.use("/large", reader((req, res, next) => ((state.reading += 1), read(req, res, next))));
  app.use(json({ limit: "1mb" }));
  app.post("/large", async (req, res) => {
    if (req.query.slow) await sleep(Number(req.query.slow));
    res.json({ got: JSON.stringify(req.body ?? null).length });
  });
  app.use((error: { status?: number; getStatus?: () => number }, _req: Request, res: Response, _next: NextFunction) => void (res.headersSent || res.status(error.getStatus?.() ?? error.status ?? 500).end()));
  server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server!.once("listening", resolve));
  const { port } = server.address() as AddressInfo;
  /** Says it's sending `length` and sends `body`. Gives the status, or "dropped". */
  const post = (length: number | null, body: string, headers: Record<string, string> = {}, path = "/large") =>
    new Promise<number | "dropped">((resolve) => {
      const req = request({ host: "127.0.0.1", port, path, method: "POST", headers: { "content-type": "application/json", ...(length !== null && { "content-length": length }), ...headers } }, (res) => {
        res.resume();
        resolve(res.statusCode!);
      });
      req.on("error", () => resolve("dropped"));
      if (length === null || body.length === length) req.end(body);
      else req.write(body);
    });
  return { state, post };
}
const body = (size: number) => JSON.stringify({ text: "x".repeat(size) });
const large = body(2 * USUAL_BODY);

describe("large bodies", () => {
  it("aren't read for someone who isn't signed in, whatever they say about the length", async () => {
    const { state, post } = await serve((read) => largeBodies(signedIn(auth), read));
    // Only the start is sent: an answer means nobody waited for the rest.
    expect(await post(4 * USUAL_BODY, "[[[")).toBe(401);
    expect(await post(null, large)).toBe(401);
    expect(state.reading).toBe(0);
  });

  it("leaves one of the usual size to the usual reader, and asks nobody who they are", async () => {
    const whose = vi.fn();
    const { state, post } = await serve((read) => largeBodies(whose, read));
    expect(await post(body(1000).length, body(1000))).toBe(200);
    expect(whose).not.toHaveBeenCalled();
    expect(state.reading).toBe(0);
  });

  it("are read for whoever says who they are: a person by their cookie, a service by its token", async () => {
    const people = await serve((read) => largeBodies(signedIn(auth), read));
    expect(await people.post(large.length, large, { cookie: "ana" })).toBe(200);
    server!.close();
    const services = await serve((read) => largeBodies(ourService(SECRET), read));
    const token = (audience: "api" | "runner") => ({ authorization: `Bearer ${signServiceToken(SECRET, { aud: audience, sub: "E2ETST" })}` });
    expect(await services.post(large.length, large, token("api"))).toBe(200);
    // Without one, or with one for another service, it's read as any request is: up to the usual size.
    for (const headers of [{}, token("runner"), { authorization: "Bearer no" }]) expect(await services.post(large.length, large, headers)).toBe(413);
    expect(services.state.reading).toBe(1);
  });

  it("are read a few at a time for each, and each one done makes room for another", async () => {
    const { state, post } = await serve((read) => largeBodies(signedIn(auth), read));
    const three = [1, 2, 3].map(() => post(large.length, large, { cookie: "ana" }, "/large?slow=300"));
    await vi.waitFor(() => expect(state.reading).toBe(3));
    expect(await post(large.length, large, { cookie: "ana" })).toBe(429);
    expect(await post(large.length, large, { cookie: "ben" })).toBe(200);
    expect(await Promise.all(three)).toEqual([200, 200, 200]);
    expect(await post(large.length, large, { cookie: "ana" })).toBe(200);
  });

  it("gives up one that stops arriving, so nobody shuts themselves out, but not one that's being worked on", async () => {
    const { state, post } = await serve((read) => largeBodies(signedIn(auth), read, { nothingForMs: 150 }));
    const stalled = [1, 2, 3].map(() => post(large.length, "[", { cookie: "ana" }));
    await vi.waitFor(() => expect(state.reading).toBe(3));
    expect(await Promise.all(stalled)).toEqual(["dropped", "dropped", "dropped"]);
    expect(await post(large.length, large, { cookie: "ana" }, "/large?slow=500")).toBe(200);
  });

  it("frees the place of someone who hangs up", async () => {
    const { state, post } = await serve((read) => largeBodies(signedIn(auth), read));
    for (let i = 0; i < 3; i += 1) void post(large.length, "[", { cookie: "ana" });
    await vi.waitFor(() => expect(state.reading).toBe(3));
    server!.closeAllConnections();
    await vi.waitFor(async () => expect(await post(large.length, large, { cookie: "ana" })).toBe(200));
  });

  it("says when who they are can't be looked up", async () => {
    const { post } = await serve((read) => largeBodies(() => Promise.reject(new Error("no database")), read));
    expect(await post(large.length, "[")).toBe(500);
  });
});
