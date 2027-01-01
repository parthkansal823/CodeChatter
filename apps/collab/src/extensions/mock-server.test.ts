/** Noticing a room's mock server being turned on, and reading it once for several calls. In the app: apps/api/test/mock-server.e2e.mjs. */
import assert from "node:assert/strict";
import { describe, it, mock } from "node:test";

import { mockRoutes, mockTokenOf, setMockServer } from "@codechatter/workspace-model/api-mock";
import * as Y from "yjs";

import { answerTo, REMEMBERED_MS, rememberedMocks, watchMockServer } from "./mock-server.js";

const ana = { source: "connection", connection: { context: { userId: "ana", name: "Ana" } } };

describe("noticing a mock server", () => {
  it("says who, and which way, once", () => {
    const doc = new Y.Doc();
    const said: string[] = [];
    const stop = watchMockServer(doc, (on, by) => said.push(`${by} ${on ? "on" : "off"}`));
    doc.transact(() => setMockServer(doc, true), ana);
    const first = mockTokenOf(doc);
    assert.match(first ?? "", /^[0-9a-f]{32}$/);
    doc.transact(() => setMockServer(doc, true), ana);
    assert.equal(mockTokenOf(doc), first);
    doc.transact(() => doc.getMap("settings").set("other", 1), ana);
    doc.transact(() => setMockServer(doc, false), ana);
    assert.equal(mockTokenOf(doc), null);
    assert.deepEqual(said, ["ana on", "ana off"]);
    stop();
    doc.transact(() => setMockServer(doc, true), ana);
    assert.notEqual(mockTokenOf(doc), first);
    assert.equal(said.length, 2);
  });

  it("leaves out what no person's connection here did, and doesn't lay it on the next person", () => {
    const doc = new Y.Doc();
    const said: string[] = [];
    watchMockServer(doc, (_on, by) => said.push(by));
    setMockServer(doc, true);
    doc.transact(() => doc.getMap("nodes").set("a", new Y.Map()), ana);
    assert.deepEqual(said, []);
  });
});

describe("reading it", () => {
  it("is done once for calls that come together, and again later", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const load = mock.fn(async (roomId: string) => ({ token: roomId, routes: [], waitMs: 0 }));
    const read = rememberedMocks(load);
    const both = await Promise.all([read("ROOM22"), read("ROOM22"), read("ROOM33")]);
    assert.deepEqual(both.map(({ token }) => token), ["ROOM22", "ROOM22", "ROOM33"]);
    assert.equal(load.mock.callCount(), 2);
    t.mock.timers.tick(REMEMBERED_MS);
    await read("ROOM22");
    assert.equal(load.mock.callCount(), 3);
  });

  it("goes on being done once when many rooms are asked for", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const load = mock.fn(async (roomId: string) => ({ token: roomId, routes: [], waitMs: 0 }));
    const read = rememberedMocks(load);
    for (let i = 0; i < 60; i += 1) await read(`R${i}`);
    for (let i = 0; i < 20; i += 1) await read("ROOM22");
    assert.equal(load.mock.callCount(), 61);
  });

  it("isn't stuck on a time it failed", async () => {
    let fails = true;
    const read = rememberedMocks(async () => {
      if (fails) throw new Error("away");
      return { token: "t", routes: [], waitMs: 0 };
    });
    await assert.rejects(read("ROOM22"), /away/);
    fails = false;
    assert.equal((await read("ROOM22")).token, "t");
  });
});

describe("what a stranger gets", () => {
  const key = `ghp_${"a1B2c3D4e5F6".repeat(3)}`;
  const example = (body: unknown) => ({ status: 200, headers: [["Content-Type", "application/json"], ["X-Key", key]], body: JSON.stringify(body) });
  const routes = mockRoutes({
    a: { kind: "request", name: `Sign in with ${key}`, method: "POST", url: "{{baseUrl}}/login", example: example({ token: key, name: "Rex", at: "{{$timestamp}}" }), order: 1 },
    b: { kind: "request", name: `Later ${key}`, method: "GET", url: "{{baseUrl}}/later", order: 2 },
    c: { kind: "request", name: "Hook", method: "POST", url: "https://hooks.example.com/services/T0AB12CD3/B0AB12CD3/a1B2c3D4e5F6a1B2c3D4e5F6", example: example({}), order: 3 },
    d: { kind: "request", name: "Pet", method: "GET", url: "{{baseUrl}}/pets/{{theIdentifierOfThePet2}}", example: example({}), "example:b": { ...example({}), name: `Gone ${key}`, status: 404, waitMs: 3_000, order: 2 }, order: 4 },
  });
  const ask = (method: string, path: string, more: { code?: string } = {}) => answerTo({ routes, waitMs: 1_000 }, { method, path, query: "", ...more });

  it("has no key in it, wherever somebody wrote one", () => {
    const signIn = ask("POST", "/login");
    assert.equal(signIn.kind, "example");
    assert.ok(signIn.kind === "example" && (JSON.parse(signIn.example.body) as { name: string }).name === "Rex");
    assert.match(JSON.stringify(signIn), /"at\\":\\"\d+/);
    for (const answer of [signIn, ask("GET", "/later"), ask("GET", "/nothing")]) assert.ok(!JSON.stringify(answer).includes(key), JSON.stringify(answer));
  });

  it("has no key in another example's name either, and waits for the longer of the two", () => {
    const pet = ask("GET", "/pets/7");
    const gone = ask("GET", "/pets/7", { code: "404" });
    const none = ask("GET", "/pets/7", { code: "500" });
    assert.ok(pet.kind === "example" && pet.example.status === 200 && pet.example.waitMs === 1_000, JSON.stringify(pet));
    assert.ok(gone.kind === "example" && gone.example.status === 404 && gone.example.waitMs === 3_000, JSON.stringify(gone));
    assert.ok(none.kind === "other-examples" && none.has.length === 2, JSON.stringify(none));
    for (const answer of [pet, gone, none]) assert.ok(!JSON.stringify(answer).includes(key), JSON.stringify(answer));
  });

  it("isn't told an address that's a key by itself", () => {
    assert.deepEqual(ask("GET", "/nothing"), { kind: "unknown", known: ["POST /login", "POST /services/T0AB12CD3/B0AB12CD3/[hidden]", "GET /pets/{{theIdentifierOfThePet2}}"] });
  });
});
