import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";

import { mockAnswer, mockRoutes, mockWaitOf, readExample, setMockWait, type MockRoute } from "./api-mock.js";
import type { SavedNode } from "./postman.js";

const json = (body: unknown, status = 200) => ({ status, statusText: "", headers: [["Content-Type", "application/json"]], body: typeof body === "string" ? body : JSON.stringify(body), bodyEncoding: "utf8" });
let order = 0;
const request = (name: string, method: string, url: string, example: unknown = null, more: SavedNode = {}): SavedNode => ({ kind: "request", name, method, url, example, order: (order += 1), parentId: null, ...more });
const saved = (...nodes: SavedNode[]) => mockRoutes(Object.fromEntries(nodes.map((node, i) => [`n${i}`, node])));
const ask = (routes: MockRoute[], line: string, made?: (name: string) => string | undefined) => {
  const [method = "", address = ""] = line.split(" ");
  const [path = "", query = ""] = address.split("?");
  return mockAnswer(routes, { method, path, query }, made && { made });
};
const said = (routes: MockRoute[], line: string) => {
  const answer = ask(routes, line);
  return answer.kind === "example" ? answer.request : answer.kind;
};
const body = (routes: MockRoute[], line: string, made?: (name: string) => string | undefined) => {
  const answer = ask(routes, line, made);
  if (answer.kind !== "example") throw new Error(answer.kind);
  return answer.example.body;
};

describe("what a request answers", () => {
  it.each([
    ["{{baseUrl}}/pets", "/pets"],
    ["{{baseUrl}}/pets/", "/pets"],
    ["{{baseUrl}}pets/1", "/pets/1"],
    ["https://api.example.com/v1/pets?limit=5#top", "/v1/pets"],
    ["http://localhost:3000/pets", "/pets"],
    ["localhost:3000/pets", "/pets"],
    ["{{host}}:{{port}}/pets/{{ petId }}", "/pets/{{ petId }}"],
    ["{{sub}}.example.com/pets", "/pets"],
    ["/pets", "/pets"],
    ["{{a/b}}/pets", "/pets"],
    ["https://api.example.com", "/"],
    ["{{baseUrl}}", "/"],
  ])("%s", (url, path) => {
    expect(saved(request("One", "GET", url))[0]?.path).toBe(path);
  });

  it("has every request that is sent to a server, in the collection's order", () => {
    const nodes: Record<string, SavedNode> = {
      late: request("Late", "GET", "{{baseUrl}}/late", null, { order: 9 }),
      folder: { kind: "folder", name: "Pets", order: 1, parentId: null },
      inside: request("Inside", "post", "{{baseUrl}}/inside", null, { parentId: "folder", order: 5 }),
      lost: request("Lost", "GET", "{{baseUrl}}/lost", null, { parentId: "gone", order: 2 }),
      socket: request("Live", "GET", "wss://example.com/live", null, { protocol: "ws" }),
      empty: request("New", "GET", ""),
    };
    expect(mockRoutes(nodes).map(({ name, method }) => `${method} ${name}`)).toEqual(["POST Inside", "GET Lost", "GET Late"]);
  });

  it("doesn't follow folders that are in each other", () => {
    expect(mockRoutes({ a: { kind: "folder", parentId: "b" }, b: { kind: "folder", parentId: "a" }, c: request("Top", "GET", "/top") }).map(({ name }) => name)).toEqual(["Top"]);
  });
});

describe("an example", () => {
  it("is one only with a status that ends a response", () => {
    expect(readExample(null)).toBeNull();
    expect(readExample({ body: "{}" })).toBeNull();
    expect(readExample({ status: 101, body: "" })).toBeNull();
    expect(readExample({ status: 700, body: "" })).toBeNull();
    expect(readExample({ status: 204 })).toEqual({ name: "204", status: 204, headers: [], body: "", base64: false, waitMs: 0 });
  });

  it("keeps only headers that are a name and a value", () => {
    expect(readExample({ status: 200, headers: [["A", "b"], ["C"], "d", ["E", 5]] })?.headers).toEqual([["A", "b"]]);
  });
});

describe("which one answers", () => {
  const routes = saved(
    request("One pet", "GET", "{{baseUrl}}/pets/{{petId}}", json("{}")),
    request("My pets", "GET", "{{baseUrl}}/pets/mine", json("{}")),
    request("Pets", "GET", "{{baseUrl}}/pets", json("{}")),
    request("Sold pets", "GET", "{{baseUrl}}/pets?status=sold", json("{}")),
    request("Pets of a kind", "GET", "{{baseUrl}}/pets?kind={{kind}}", json("{}")),
    request("New pet", "POST", "{{baseUrl}}/pets", json("{}", 201)),
    request("Photo", "GET", "{{baseUrl}}/pets/{{petId}}/photo.{{format}}", json("{}")),
    request("Not yet", "DELETE", "{{baseUrl}}/pets/{{petId}}"),
    request("Two words", "GET", "{{baseUrl}}/lost%20pets", json("{}")),
  );

  it.each([
    ["GET /pets", "Pets"],
    ["GET /pets/", "Pets"],
    ["GET /pets?page=2", "Pets"],
    ["GET /pets?status=sold", "Sold pets"],
    ["GET /pets?status=sold&page=2", "Sold pets"],
    ["GET /pets?kind=dog", "Pets of a kind"],
    ["GET /pets/mine", "My pets"],
    ["GET /pets/7", "One pet"],
    ["GET /pets/a%2Fb", "One pet"],
    ["GET /pets/7/photo.png", "Photo"],
    ["GET /lost%20pets", "Two words"],
    ["HEAD /pets", "Pets"],
    ["POST /pets", "New pet"],
    ["DELETE /pets/7", "no-example"],
    ["GET /pets/7/photo", "unknown"],
    ["GET /Pets", "unknown"],
    ["GET /", "unknown"],
  ])("%s", (line, name) => {
    expect(said(routes, line)).toBe(name);
  });

  it("says which methods there are, and what there is", () => {
    expect(ask(routes, "PATCH /pets")).toEqual({ kind: "wrong-method", allow: ["GET", "POST"] });
    const unknown = ask(routes, "GET /cats");
    expect(unknown.kind === "unknown" && unknown.known).toContain("GET /pets/{{petId}}");
    expect(unknown.kind === "unknown" && unknown.known.filter((one) => one === "GET /pets")).toHaveLength(1);
  });

  it("takes the one with an example, of two that are alike", () => {
    expect(said(saved(request("First", "GET", "/a"), request("Second", "GET", "/a", json("{}"))), "GET /a")).toBe("Second");
    expect(said(saved(request("First", "GET", "/a", json("{}")), request("Second", "GET", "/a", json("{}"))), "GET /a")).toBe("First");
    // One that's written out is meant, even when nobody has saved its example yet.
    expect(said(saved(request("Mine", "GET", "/a/mine"), request("Any", "GET", "/a/{{id}}", json("{}"))), "GET /a/mine")).toBe("no-example");
  });
});

describe("what's filled in", () => {
  it("is what the call has in a variable's place", () => {
    const routes = saved(request("Pet", "GET", "{{baseUrl}}/pets/{{petId}}?lang={{lang}}", { ...json('{"id": {{petId}}, "at": "/pets/{{ petId }}", "lang": "{{lang}}", "name": "{{name}}"}'), headers: [["Content-Type", "application/json"], ["X-Pet", "{{petId}}"]] }));
    expect(body(routes, "GET /pets/7?lang=hi")).toBe('{"id": 7, "at": "/pets/7", "lang": "hi", "name": "{{name}}"}');
    expect(body(routes, "GET /pets/rex")).toBe('{"id": "rex", "at": "/pets/rex", "lang": "{{lang}}", "name": "{{name}}"}');
    const answer = ask(routes, "GET /pets/7");
    expect(answer.kind === "example" && answer.example.headers).toContainEqual(["X-Pet", "7"]);
  });

  it("can be made anew for each call", () => {
    const routes = saved(request("New", "POST", "/pets", json('{"id": "{{$guid}}", "at": {{$timestamp}}}')));
    expect(body(routes, "POST /pets", (name) => ({ $guid: "g-1", $timestamp: "1700" })[name])).toBe('{"id": "g-1", "at": 1700}');
  });

  it("leaves a file as it is", () => {
    const routes = saved(request("Picture", "GET", "/p/{{id}}", { status: 200, headers: [["Content-Type", "image/png"]], body: "e3tpZH19", bodyEncoding: "base64" }));
    expect(body(routes, "GET /p/7")).toBe("e3tpZH19");
  });

  it("never breaks the example's JSON, or adds to it", () => {
    const routes = saved(request("Pet", "GET", "/pets/{{id}}", json('{"id": "{{id}}", "by": {{id}}, "said": "a \\" {{id}}", "ok": true}')));
    fc.assert(
      fc.property(fc.string({ minLength: 1, unit: "grapheme" }), (id) => {
        fc.pre(id.isWellFormed());
        const made = JSON.parse(body(routes, `GET /pets/${encodeURIComponent(id)}`)) as Record<string, unknown>;
        expect(Object.keys(made)).toEqual(["id", "by", "said", "ok"]);
        expect(made).toMatchObject({ id, said: `a " ${id}`, ok: true });
      }),
    );
  });
});

describe("a request with several examples", () => {
  const one = (more: SavedNode = {}) => saved(request("One pet", "GET", "/pets/{{id}}", json('{"id": {{id}}}'), { "example:b": { ...json('{"gone": {{id}}}', 404), name: "No such pet", order: 2 }, "example:a": { ...json("{}", 500), statusText: "Internal Server Error", waitMs: 99_999, order: 3 }, ...more }));
  const asked = (routes: MockRoute[], more: { code?: string; name?: string }) => mockAnswer(routes, { method: "GET", path: "/pets/7", query: "", ...more });

  it("sends the first, or the one that's chosen", () => {
    expect(body(one(), "GET /pets/7")).toBe('{"id": 7}');
    expect(body(one({ sentExample: "example:b" }), "GET /pets/7")).toBe('{"gone": 7}');
    expect(body(one({ sentExample: "example:removed" }), "GET /pets/7")).toBe('{"id": 7}');
    expect(body(one({ example: null }), "GET /pets/7")).toBe('{"gone": 7}');
  });

  it("sends another to a call that asks, by its status or its name", () => {
    expect(asked(one(), { code: "404" })).toMatchObject({ kind: "example", example: { name: "No such pet", status: 404, body: '{"gone": 7}' } });
    expect(asked(one(), { name: " no such PET " })).toMatchObject({ kind: "example", example: { status: 404 } });
    expect(asked(one(), { name: "internal server error" })).toMatchObject({ kind: "example", example: { status: 500 } });
    expect(asked(one(), { code: "200", name: "No such pet" })).toEqual({ kind: "other-examples", request: "One pet", has: ["200 200", "404 No such pet", "500 Internal Server Error"] });
    expect(asked(saved(request("None", "GET", "/pets/{{id}}")), { code: "404" })).toEqual({ kind: "no-example", request: "None" });
  });

  it("waits as long as it says, up to ten seconds", () => {
    expect(one()[0]?.examples.map(({ waitMs }) => waitMs)).toEqual([0, 0, 10_000]);
    for (const waitMs of [-1, "5", null, Number.NaN]) expect(readExample({ status: 200, waitMs })?.waitMs).toBe(0);
  });

  it("can all be slow, and at once again", () => {
    const doc = new Y.Doc();
    expect(mockWaitOf(doc)).toBe(0);
    setMockWait(doc, 2_000);
    expect(mockWaitOf(doc)).toBe(2_000);
    doc.getMap("settings").set("mockWaitMs", 1e9);
    expect(mockWaitOf(doc)).toBe(10_000);
    setMockWait(doc, 0);
    expect(doc.getMap("settings").has("mockWaitMs")).toBe(false);
  });

  it("has an end to how many", () => {
    const many = Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`example:${i}`, { ...json("{}"), order: i }]));
    expect(one(many)[0]?.examples).toHaveLength(20);
  });
});

describe("what one call can cost", () => {
  const quick = (act: () => void) => {
    const started = process.threadCpuUsage().user;
    act();
    expect((process.threadCpuUsage().user - started) / 1000).toBeLessThan(500);
  };

  it("ends, however often a name is in the example", () => {
    const routes = saved(request("Many", "GET", "/{{a}}", json(`["${"{{a}}".repeat(60_000)}"]`)), request("Header", "GET", "/h/{{a}}", { ...json("{}"), headers: [["X-A", "{{a}}".repeat(1000)], ["X-B", "{{a}}"]] }));
    quick(() => expect(ask(routes, `GET /${"x".repeat(4000)}`)).toEqual({ kind: "too-large", request: "Many" }));
    expect(said(routes, "GET /1")).toBe("Many");
    const answer = ask(routes, `GET /h/${"x".repeat(100)}`);
    expect(answer.kind === "example" && answer.example.headers.map(([name]) => name)).toEqual(["X-B"]);
  });

  it("is little for a quote that never closes", () => {
    const routes = saved(request("Open", "GET", "/{{a}}", json(`{"a": "${'\\"'.repeat(150_000)} {{a}}`)));
    quick(() => expect(body(routes, 'GET /%22')).toMatch(/ \\"$/));
  });

  it("is nothing for an example that's too large to be one", () => {
    expect(said(saved(request("Huge", "GET", "/a", json("x".repeat(400_001)))), "GET /a")).toBe("too-large");
  });

  it("is for a number of requests", () => {
    const routes = saved(...Array.from({ length: 2_100 }, (_, i) => request(`R${i}`, "GET", `/r${i}/{{a}}/{{b}}`, json("{}"))));
    expect(routes).toHaveLength(2_000);
    quick(() => expect(said(routes, "GET /r1999/1/2")).toBe("R1999"));
  });
});

it("lists only what it could answer", () => {
  expect(ask(saved(request("Private", "POST", "https://hooks.example.com/services/T1/B1/x"), request("Pets", "GET", "/pets", json("[]"))), "GET /")).toEqual({ kind: "unknown", known: ["GET /pets"] });
});

it("answers at once, whatever is written in an address", () => {
  const many = `/${"{{a}}x".repeat(600)}y`;
  const routes = saved(request("Slow", "GET", many, json("{}")), request("Quotes", "GET", "/q/{{a}}", json(`{"a":${'"'.repeat(20_001)}`)));
  const started = process.threadCpuUsage().user;
  expect(said(routes, `GET /${"x".repeat(8000)}`)).toBe("unknown");
  expect(said(routes, "GET /q/1")).toBe("Quotes");
  expect((process.threadCpuUsage().user - started) / 1000).toBeLessThan(500);
});
