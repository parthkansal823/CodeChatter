import { createContext, runInContext } from "node:vm";
import { describe, expect, it } from "vitest";

import { postmanCollection, postmanEnvironment, type SavedNode } from "./postman.js";

const request = (fields: SavedNode): SavedNode => ({ kind: "request", name: "One", parentId: null, order: 1, method: "GET", url: "https://api.example.com/", ...fields });
type Item = { name: string; item?: Item[]; request: Record<string, never> & { method: string; header: unknown[]; url: Record<string, unknown>; auth: Record<string, unknown>; body?: Record<string, unknown> }; event?: Array<{ listen: string; script: { exec: string[] } }>; response: Array<Record<string, unknown>> };
const items = (nodes: Record<string, SavedNode>, folder: string | null = null) => (postmanCollection(nodes, { name: "Mine", folder }).collection as { item: Item[] }).item;
const only = (fields: SavedNode) => items({ r: request(fields) })[0]!;

describe("a Postman collection", () => {
  it("has the requests in their folders, in order", () => {
    const nodes = {
      b: request({ name: "B", order: 2, parentId: "f" }),
      a: request({ name: "A", order: 1, parentId: "f" }),
      f: { kind: "folder", name: "Pets", parentId: null, order: 5 },
      g: { kind: "folder", name: "Inside", parentId: "f", order: 9 },
      lost: request({ name: "Its folder is gone", parentId: "nowhere", order: 9 }),
      w: request({ name: "Live", protocol: "ws", url: "wss://api.example.com/live" }),
    };
    const { collection, requests, folders, sockets } = postmanCollection(nodes, { name: "Mine" });
    expect(collection.info).toEqual({ name: "Mine", schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json" });
    expect(items(nodes).map(({ name, item }) => [name, item?.map((one) => one.name)])).toEqual([["Pets", ["A", "B", "Inside"]], ["Its folder is gone", undefined]]);
    expect([requests, folders, sockets]).toEqual([3, 2, ["Live"]]);
    expect(items(nodes, "f").map(({ name }) => name)).toEqual(["A", "B", "Inside"]);
    // Two folders put into each other by two people at once are in neither place, as in API Studio, and don't go round for ever.
    expect(items({ x: { kind: "folder", name: "X", parentId: "y" }, y: { kind: "folder", name: "Y", parentId: "x" } })).toEqual([]);
  });

  it("takes an address apart without breaking a {{variable}}", () => {
    const url = (address: string, params: unknown[] = []) => only({ url: address, params }).request.url;
    expect(url("https://api.example.com:8443/v1/pets?limit=5&x#top")).toEqual({ raw: "https://api.example.com:8443/v1/pets?limit=5&x#top", protocol: "https", host: ["api", "example", "com"], port: "8443", path: ["v1", "pets"], query: [{ key: "limit", value: "5" }, { key: "x", value: null }], hash: "top" });
    expect(url("{{api.base}}/pets/{{a/b}}/")).toEqual({ raw: "{{api.base}}/pets/{{a/b}}/", host: ["{{api.base}}"], path: ["pets", "{{a/b}}", ""] });
    expect(url("http://localhost:{{port}}")).toEqual({ raw: "http://localhost:{{port}}", protocol: "http", host: ["localhost"], port: "{{port}}" });
    expect(url("http://[::1]:3000/a.b")).toMatchObject({ host: ["[::1]"], port: "3000", path: ["a.b"] });
    expect(url("https://a.example/?on=1", [{ key: "on", value: "1", enabled: true }, { key: "off", value: "2", enabled: false }]).query).toEqual([{ key: "on", value: "1" }, { key: "off", value: "2", disabled: true }]);
  });

  it("says each kind of sign-in, and which have a password in them", () => {
    const auth = (value: Record<string, unknown>) => only({ auth: value }).request.auth;
    expect(auth({ type: "none", token: "kept from before" })).toEqual({ type: "noauth" });
    expect(auth({ type: "bearer", token: "{{token}}" })).toEqual({ type: "bearer", bearer: [{ key: "token", value: "{{token}}", type: "string" }] });
    expect(auth({ type: "basic", username: "ada", password: "pw" }).basic).toMatchObject([{ key: "username", value: "ada" }, { key: "password", value: "pw" }]);
    const fields = (value: Record<string, unknown>) => Object.fromEntries((auth({ type: "oauth2", ...value }).oauth2 as Array<{ key: string; value: string }>).map((one) => [one.key, one.value]));
    expect(fields({ grant: "clientCredentials", tokenUrl: "https://id.test/token", clientId: "app", clientSecret: "{{s}}", authUrl: "left over", clientIn: "body" })).toEqual({
      grant_type: "client_credentials", accessTokenUrl: "https://id.test/token", clientId: "app", clientSecret: "{{s}}", client_authentication: "body", addTokenTo: "header" });
    expect(fields({ grant: "authorizationCode", authUrl: "https://id.test/a", tokenUrl: "https://id.test/t", clientId: "app", scope: "read" })).toMatchObject({ grant_type: "authorization_code_with_pkce", authUrl: "https://id.test/a", challengeAlgorithm: "S256", scope: "read", client_authentication: "header" });
    const named = (value: Record<string, unknown>) => postmanCollection({ a: request({ name: "It", auth: { type: "oauth2", clientSecret: "{{s}}", ...value } }) }, { name: "x" }).withCredentials.length;
    expect([named({}), named({ clientSecret: "typed" }), named({ grant: "password", password: "typed" }), named({ grant: "clientCredentials", password: "left over" })]).toEqual([0, 1, 1, 0]);
    expect(auth({ type: "apiKey", key: "x-key", value: "1", in: "query" }).apikey).toMatchObject([{ value: "x-key" }, { value: "1" }, { value: "query" }]);
    const { withCredentials } = postmanCollection({ a: request({ name: "Typed", auth: { type: "bearer", token: "abc" } }), b: request({ name: "Named", auth: { type: "bearer", token: "{{token}}" } }), c: request({ name: "Empty", auth: { type: "basic", username: "x", password: "" } }), d: request({ name: "In a header", headers: [{ key: "Authorization", value: "Bearer abc" }] }), e: request({ name: "Named there", headers: [{ key: "X-API-Key", value: "{{key}}" }] }) }, { name: "Mine" });
    expect(withCredentials).toEqual(["Typed", "In a header"]);
  });

  it("has each kind of body, only the one that's sent", () => {
    const body = (value: Record<string, unknown>, more: SavedNode = {}) => only({ method: "POST", body: { text: "left over", form: [], query: "", variables: "", ...value }, ...more }).request.body;
    expect(body({ mode: "none" })).toBeUndefined();
    expect(body({ mode: "json", text: '{"a":1}' })).toEqual({ mode: "raw", raw: '{"a":1}', options: { raw: { language: "json" } } });
    expect(body({ mode: "json", text: "{}" }, { method: "HEAD" })).toBeUndefined();
    expect(body({ mode: "graphql", query: "{ pets }", variables: '{"n":1}' })).toEqual({ mode: "graphql", graphql: { query: "{ pets }", variables: '{"n":1}' } });
    const form = [{ key: "a", value: "1", enabled: true }, { key: "b", value: "2", enabled: false }, { key: "doc", kind: "file", fileName: "docs/plan.pdf", fileId: "f1", contentType: "application/pdf", enabled: true }, { key: "none", kind: "file", enabled: true }];
    expect(body({ mode: "form", form })).toEqual({ mode: "urlencoded", urlencoded: [{ key: "a", value: "1", type: "text" }, { key: "b", value: "2", type: "text", disabled: true }] });
    expect(body({ mode: "multipart", form })!.formdata).toEqual([{ key: "a", type: "text", value: "1" }, { key: "b", type: "text", value: "2", disabled: true }, { key: "doc", type: "file", src: "docs/plan.pdf", contentType: "application/pdf" }, { key: "none", type: "file", src: [] }]);
    // The boundary Postman makes is in the header it makes.
    expect(only({ method: "POST", headers: [{ key: "Content-Type", value: "multipart/form-data", enabled: true }, { key: "X-A", value: "1", enabled: false }], body: { mode: "multipart", form } }).request.header).toEqual([{ key: "X-A", value: "1", disabled: true }]);
  });

  it("keeps scripts, a saved example, and no cookies where that's chosen", () => {
    const item = only({ preScript: "a();\nb();", testScript: "c();", useCookieJar: false, example: { status: 201, statusText: "Created", headers: [["content-type", "application/json"]], body: "{}", bodyEncoding: "text" } });
    expect(item.event).toEqual([{ listen: "prerequest", script: { type: "text/javascript", exec: ["a();", "b();"] } }, { listen: "test", script: { type: "text/javascript", exec: ["c();"] } }]);
    expect(item.response).toMatchObject([{ name: "201 Created", code: 201, status: "Created", _postman_previewlanguage: "json", body: "{}" }]);
    expect(item).toMatchObject({ protocolProfileBehavior: { disableCookies: true } });
    expect(only({ example: { status: 200, headers: [], body: "AAAA", bodyEncoding: "base64" } }).response).toEqual([]);
    const several = only({ example: { status: 200, statusText: "OK", headers: [], body: "{}" }, "example:b": { status: 500, statusText: "", headers: [], body: "", order: 2 }, "example:a": { name: "No such pet", status: 404, statusText: "Not Found", headers: [], body: "", order: 1 } });
    expect(several.response).toMatchObject([{ name: "200 OK", code: 200 }, { name: "No such pet", code: 404 }, { name: "500", code: 500 }]);
    expect(only({}).event).toBeUndefined();
  });
});

describe("checks as a script", () => {
  /** Runs what a request's checks became, against a response, with as much of `pm` as they use. */
  function run(fields: SavedNode, body: string, status = 200) {
    const results: Record<string, boolean> = {};
    const saved: Record<string, string> = {};
    const expectOf = (actual: unknown, not = false): Record<string, unknown> => {
      const is = (ok: boolean) => {
        if (ok === not) throw new Error("no");
      };
      return { equal: (other: unknown) => is(actual === other), match: (pattern: RegExp) => is(pattern.test(String(actual))), below: (n: number) => is((actual as number) < n), above: (n: number) => is((actual as number) > n) };
    };
    const pm = {
      test: (name: string, check: () => void) => {
        try {
          check();
          results[name] = true;
        } catch {
          results[name] = false;
        }
      },
      expect: (actual: unknown) => ({ to: { ...expectOf(actual), not: expectOf(actual, true), be: expectOf(actual) } }),
      environment: { set: (name: string, value: string) => void (saved[name] = value) },
      response: { code: status, responseTime: 120, text: () => body, json: () => JSON.parse(body) as unknown, headers: { get: (name: string) => ({ "x-id": "7" })[name.toLowerCase()] } },
    };
    const script = only(fields).event!.find(({ listen }) => listen === "test")!.script.exec.join("\n");
    runInContext(script, createContext({ pm }));
    return { results, saved, script };
  }
  const check = (kind: string, target: string, op: string, expected = "", enabled = true) => ({ id: "1", kind, target, op, expected, enabled });

  it("passes and fails as the checks did", () => {
    const body = JSON.stringify({ items: [{ id: 5, name: "Rex", tags: ["a", "b"] }], total: 1, text: "5", nothing: null, "odd key": true });
    const { results } = run(
      {
        assertions: [
          check("status", "", "equals", "200"), check("status", "", "notEquals", "200"), check("time", "", "below", "500"), check("header", "X-Id", "exists"), check("header", "X-No", "notExists"), check("header", "X-Id", "equals", "7"),
          check("body", "", "contains", "Rex"), check("json", "$.items[0].id", "equals", "5"), check("json", "$.text", "equals", "5"), check("json", "$.text", "equals", '"5"'), check("json", "$.total", "equals", '"1"'),
          check("json", "$.items[0].tags", "equals", '[ "a", "b" ]'), check("json", "$.items[0].tags", "contains", "b"), check("json", "$.items[0]", "contains", "name"), check("json", "$.items.length", "above", "0"), check("json", "$.nothing", "exists"),
          check("json", "$.gone.far", "exists"), check("json", "$.gone.far", "notExists"), check("json", "$.gone", "notEquals", "1"), check("json", "$['odd key']", "equals", "true"), check("json", "$.nothing", "below", "5"), check("json", "$.items[0].name", "matches", "^R"),
          check("json", "$..", "exists"),
        ],
      },
      body,
    );
    expect(results).toEqual({
      "Status equals 200": true, "Status isn't 200": false, "Response time is below 500 ms": true, "Header X-Id exists": true, "Header X-No doesn't exist": true, "Header X-Id equals 7": true,
      "Body contains Rex": true, "JSON $.items[0].id equals 5": true, "JSON $.text equals 5": true, 'JSON $.text equals "5"': true, 'JSON $.total equals "1"': false,
      'JSON $.items[0].tags equals [ "a", "b" ]': true, "JSON $.items[0].tags contains b": true, "JSON $.items[0] contains name": true, "JSON $.items.length is above 0": true, "JSON $.nothing exists": true,
      "JSON $.gone.far exists": false, "JSON $.gone.far doesn't exist": true, "JSON $.gone isn't 1": false, "JSON $['odd key'] equals true": true, "JSON $.nothing is below 5": false, "JSON $.items[0].name matches ^R": true,
      "JSON $.. exists": false,
    });
    expect(run({ assertions: [check("json", "$.a", "notExists"), check("json", "$.a", "exists")] }, "<html>").results).toEqual({ "JSON $.a doesn't exist": false, "JSON $.a exists": false });
  });

  it("saves what the request saved, and leaves alone what isn't there", () => {
    const save = (variable: string, source: string, path = "", enabled = true) => ({ id: variable, variable, source, path, enabled });
    const { saved, script } = run({ extracts: [save("token", "json", "$.token"), save("who", "json", "$.who"), save("gone", "json", "$.gone"), save("id", "header", "X-Id"), save("status", "status"), save("off", "status", "", false), save("", "status")], testScript: "pm.test('mine', () => {});" }, JSON.stringify({ token: "t1", who: { name: "Ada" } }));
    expect(saved).toEqual({ token: "t1", who: '{"name":"Ada"}', id: "7", status: "200" });
    expect(script).toContain("// keep(\"off\"");
    expect(script.endsWith("pm.test('mine', () => {});")).toBe(true);
    // Its names stay in its own block, and it has none it doesn't use.
    expect(script).not.toMatch(/const contains|const text/);
    expect(() => run({ extracts: [save("a", "json", "$.a")], testScript: "const at = 1; const body = at;" }, "{}")).not.toThrow();
  });

  it("can't be broken out of by what's typed in a check", () => {
    const nasty = '"); throw new Error("out"); ("\n*/ `${1}`\u2028';
    const { results } = run({ assertions: [check("body", "", "contains", nasty), check("header", nasty, "exists", "", false)] }, nasty);
    expect(Object.values(results)).toEqual([true]);
  });
});

it("an environment has a secret's name and never its value", () => {
  expect(postmanEnvironment({ name: "Live", variables: [{ key: "host", value: "a.example", enabled: true }, { key: "token", value: "slipped-in", secret: true, enabled: false }, { key: "", value: "x" }] })).toEqual({
    name: "Live",
    values: [{ key: "host", value: "a.example", type: "default", enabled: true }, { key: "token", value: "", type: "secret", enabled: false }],
    _postman_variable_scope: "environment",
  });
});
