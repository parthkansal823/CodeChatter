/** Verify Postman inheritance, representation and bounded handling of untrusted collections without executing anything. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { postmanCollection } from "@codechatter/workspace-model/postman";

import { emptyAuth, resolveRequest, withQuery } from "../../../../../../packages/contracts/src/http-studio/request";
import { IMPORT_TEXT_LIMIT } from "./import-openapi";
import { parsePostman } from "./import-postman";
import { variableLookup } from "./local-store";

const collection = (extra: Record<string, unknown> = {}) => ({ info: { name: "Pet collection", schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json" }, item: [{ name: "Health", request: { method: "GET", url: "https://api.example.test/health" } }], ...extra });
const parse = (value: unknown) => parsePostman(JSON.stringify(value));

test("Postman 2.1 imports nested folders, structured URL rows, inherited auth and variables, not credential values", () => {
  const plan = parse(collection({ variable: [{ key: "baseUrl", value: "https://api.example.test" }, { key: "token", value: "private-collection-token" }, { key: "special", value: "private-explicit-secret", type: "secret" }], auth: { type: "bearer", bearer: [{ key: "token", value: "{{token}}" }] }, item: [
    { name: "Pets", item: [
      { name: "Read pet", request: { method: "GET", url: { raw: "{{baseUrl}}/pets/:petId?limit=5", variable: [{ key: "petId", value: "42" }], query: [{ key: "limit", value: "5" }, { key: "filter", value: "active", disabled: true }] }, header: [{ key: "Accept", value: "application/json" }, { key: "X-API-Key", value: "private-header-key", disabled: true }] } },
      { name: "Admin", auth: { type: "basic", basic: [{ key: "username", value: "private-user" }, { key: "password", value: "private-pass" }] }, item: [
        { name: "Create pet", request: { method: "POST", auth: { type: "inherit" }, url: "{{baseUrl}}/pets", body: { mode: "raw", raw: '{"name":"Nora","password":"private-body-pass"}', options: { raw: { language: "json" } } } } },
        { name: "Public", request: { method: "GET", auth: { type: "noauth" }, url: "{{baseUrl}}/public" } },
      ] },
    ] },
  ] }));
  assert.equal(plan.format, "postman");
  assert.deepEqual(plan.folders.map((folder) => [folder.name, folder.parentId]), [["Pets", null], ["Admin", "folder-1"]]);
  assert.equal(plan.requests.length, 3);
  const [get, post, publicRequest] = plan.requests;
  assert.equal(get!.folderId, "folder-1");
  assert.equal(get!.url, "{{baseUrl}}/pets/{{petId}}");
  assert.deepEqual(get!.params, [{ key: "limit", value: "5", enabled: true }, { key: "filter", value: "active", enabled: false }]);
  assert.equal(get!.headers[1]!.value, "{{X-API-Key}}");
  assert.equal(get!.headers[1]!.enabled, false);
  assert.equal(get!.auth.type, "bearer");
  assert.equal(post!.folderId, "folder-2");
  assert.equal(post!.auth.type, "basic");
  assert.equal(post!.auth.username, "{{username}}");
  assert.deepEqual(JSON.parse(post!.body.text), { name: "Nora", password: "{{password}}" });
  assert.equal(publicRequest!.auth.type, "none");
  assert.equal(plan.variables.find((variable) => variable.key === "baseUrl")!.value, "https://api.example.test");
  assert.equal(plan.variables.find((variable) => variable.key === "petId")!.value, "42");
  assert.equal(plan.variables.find((variable) => variable.key === "special")!.secret, true);
  assert.ok(plan.variables.filter((variable) => variable.secret).every((variable) => variable.value === ""));
  assert.ok(!JSON.stringify(plan).includes("private-"));
});

test("Postman 2.0 accepts string requests and URLs, URL-encoded rows and raw text without executing scripts", () => {
  const oldFetch = globalThis.fetch;
  globalThis.fetch = (() => { throw new Error("Unexpected network request"); }) as typeof fetch;
  try {
    const plan = parse(collection({ info: { name: "Old collection", schema: "https://schema.getpostman.com/json/collection/v2.0.0/collection.json" }, event: [{ listen: "prerequest", script: { exec: ["fetch('https://never-fetch.invalid')"] } }], item: [
      { name: "Plain URL", request: "https://example.test/pets?q=all&token=private-query-token" },
      { name: "Text", request: { method: "POST", url: "https://example.test/text", body: { mode: "raw", raw: "hello world" } } },
      { name: "Form", request: { method: "POST", url: "https://example.test/form", body: { mode: "urlencoded", urlencoded: [{ key: "name", value: "Milo" }, { key: "secret", value: "private-form-secret", disabled: true }] } } },
    ] }));
    assert.equal(plan.requests[0]!.method, "GET");
    assert.equal(plan.requests[0]!.url, "https://example.test/pets");
    assert.deepEqual(plan.requests[0]!.params, [{ key: "q", value: "all", enabled: true }, { key: "token", value: "{{token}}", enabled: true }]);
    assert.equal(plan.requests[1]!.body.mode, "text");
    assert.equal(plan.requests[1]!.body.text, "hello world");
    assert.deepEqual(plan.requests[2]!.body.form, [{ key: "name", value: "Milo", enabled: true }, { key: "secret", value: "{{secret}}", enabled: false }]);
    assert.equal(plan.counts.scripts, 3);
    assert.ok(!JSON.stringify(plan).includes("fetch("));
    assert.ok(!JSON.stringify(plan).includes("private-"));
  } finally { globalThis.fetch = oldFetch; }
});

test("Postman 2.0 object auth and text header-list use their real schema shapes", () => {
  const plan = parsePostman("\uFEFF" + JSON.stringify(collection({ info: { name: "Old auth", schema: "https://schema.getpostman.com/json/collection/v2.0.0/collection.json" }, auth: { type: "basic", basic: { username: "{{account}}", password: "private-old-password" } }, variable: [{ key: "account", value: "private-old-user" }], item: [
    { request: { method: "GET", url: "https://example.test", header: "Accept: application/json\r\nAuthorization: private-old-header\r\nX-URL: https://example.test/a:b" } },
    { name: "Bearer folder", auth: { type: "bearer", bearer: { token: "{{oldBearer}}" } }, item: [{ request: { method: "GET", url: "https://example.test", auth: { type: "inherit" } } }] },
    { request: { method: "GET", url: "https://example.test", auth: { type: "apikey", apikey: { key: "X-Key", value: "private-old-api-key", in: "header" } } } },
  ] })));
  assert.equal(plan.requests[0]!.auth.type, "basic");
  assert.equal(plan.requests[0]!.auth.username, "{{account}}");
  assert.deepEqual(plan.requests[0]!.headers, [{ key: "Accept", value: "application/json", enabled: true }, { key: "Authorization", value: "{{Authorization}}", enabled: true }, { key: "X-URL", value: "https://example.test/a:b", enabled: true }]);
  assert.equal(plan.requests.find((request) => request.folderId !== null)!.auth.token, "{{oldBearer}}");
  assert.equal(plan.requests.find((request) => request.auth.type === "apiKey")!.auth.value, "{{apiKey}}");
  assert.ok(!JSON.stringify(plan).includes("private-"));
});

test("JSON without a language hint is sanitized; invalid JSON is skipped and expansion errors cannot reveal raw credentials", () => {
  const plan = parse(collection({ item: [
    { request: { method: "POST", url: "https://example.test", body: { mode: "raw", raw: '{"token":"private-implicit-json"}' } } },
    { request: { method: "POST", url: "https://example.test", body: { mode: "raw", raw: '{"password":"private-invalid-json",', options: { raw: { language: "json" } } } } },
  ] }));
  assert.deepEqual(JSON.parse(plan.requests[0]!.body.text), { token: "{{token}}" });
  assert.equal(plan.requests[1]!.body.mode, "none");
  assert.ok(!JSON.stringify(plan).includes("private-"));
  const raw = JSON.stringify({ password: "private-raw-password", values: Array.from({ length: 100 }, () => "x".repeat(4096)) });
  assert.throws(() => parse(collection({ item: Array.from({ length: 10 }, () => ({ request: { method: "POST", url: "https://example.test", body: { mode: "raw", raw, options: { raw: { language: "json" } } } } })) })), /too much expansion/);
});

test("URL-shaped public variables and examples discard credentials without nested secret placeholders", () => {
  const plan = parse(collection({ variable: [{ key: "baseUrl", value: "https://alice:private-url-pass@example.test?api%5Fkey=private-url-key&q=public" }], item: [{ request: { method: "POST", url: "{{baseUrl}}/pets", body: { mode: "raw", raw: JSON.stringify({ link: "https://alice:private-example-pass@example.test?token=private-example-token&q=ok" }) } } }] }));
  assert.equal(plan.variables.find((variable) => variable.key === "baseUrl")!.value, "https://example.test?q=public");
  assert.deepEqual(JSON.parse(plan.requests[0]!.body.text), { link: "https://example.test?q=ok" });
  assert.ok(!JSON.stringify(plan).includes("private-"));
});

test("multipart forms keep every field: files by name only, several of one field, turned off ones and their types", () => {
  const plan = parse(collection({ item: [{ name: "Upload", event: [{ script: { exec: ["dangerous-code()"] } }], request: { method: "POST", url: "https://example.test/upload", header: [{ key: "Content-Type", value: "multipart/form-data" }], body: { mode: "formdata", formdata: [
    { key: "caption", type: "text", value: "photo\r\n--CodeChatterImport0" }, { key: "hidden", type: "text", value: "excluded", disabled: true }, { key: "attachment", type: "file", src: "C:/private/photo.png" },
    { key: "pages", type: "file", src: ["/home/private/one.pdf", "two.pdf"], contentType: "application/pdf" }, { key: "later", type: "file", src: null, disabled: true }, { key: "token", type: "text", value: "private-form-token", contentType: "text/plain" },
  ] } } }] }));
  const request = plan.requests[0]!;
  assert.equal(request.body.mode, "multipart");
  assert.equal(request.body.text, "");
  assert.deepEqual(request.body.form, [
    { key: "caption", value: "photo\r\n--CodeChatterImport0", enabled: true },
    { key: "hidden", value: "excluded", enabled: false },
    { key: "attachment", value: "", enabled: true, kind: "file", fileName: "photo.png" },
    { key: "pages", value: "", enabled: true, kind: "file", fileName: "one.pdf", contentType: "application/pdf" },
    { key: "pages", value: "", enabled: true, kind: "file", fileName: "two.pdf", contentType: "application/pdf" },
    { key: "later", value: "", enabled: false, kind: "file" },
    { key: "token", value: "{{token}}", enabled: true, contentType: "text/plain" },
  ]);
  // The boundary is made when it's sent, so the typed header would only be wrong.
  assert.deepEqual(request.headers, []);
  assert.ok(!JSON.stringify(plan).includes("private"));
  assert.equal(plan.counts.files, 4);
  assert.equal(plan.counts.scripts, 1);
  assert.ok(plan.warnings.some((warning) => /only their names/.test(warning)));
});

test("structured URLs work without raw, inherit collection auth and redact literals from all supported auth kinds", () => {
  const plan = parse(collection({ auth: { type: "bearer", bearer: [{ key: "token", value: "private-bearer" }] }, item: [
    { request: { method: "GET", url: { protocol: "https", host: ["api", "example", "test"], port: "8443", path: ["pets", ":id"], variable: [{ key: "id", value: "10" }] } } },
    { request: { method: "GET", url: "https://example.test", auth: { type: "apikey", apikey: [{ key: "key", value: "X-Key" }, { key: "value", value: "private-api-key" }, { key: "in", value: "query" }] } } },
    { request: { method: "GET", url: "https://private-user:private-pass@example.test", auth: { type: "basic", basic: [{ key: "username", value: "private-user" }, { key: "password", value: "private-pass" }] } } },
  ] }));
  assert.equal(plan.requests[0]!.url, "https://api.example.test:8443/pets/{{id}}");
  assert.equal(plan.requests[0]!.auth.token, "{{token}}");
  assert.deepEqual(plan.requests[1]!.auth, { ...emptyAuth(), type: "apiKey", key: "X-Key", value: "{{apiKey}}", in: "query" });
  assert.equal(plan.requests[2]!.url, "https://example.test");
  assert.ok(!JSON.stringify(plan).includes("private-"));
});

test("OAuth 2.0 comes with how to get a token, and no secret or token", () => {
  const oauth = (fields: Record<string, string>) => ({ request: { method: "GET", url: "https://example.test", auth: { type: "oauth2", oauth2: Object.entries(fields).map(([key, value]) => ({ key, value })) } } });
  const plan = parse(collection({ item: [
    oauth({ grant_type: "client_credentials", accessTokenUrl: "{{id}}/token", clientId: "app", clientSecret: "private-1", scope: "read write", client_authentication: "body", accessToken: "private-2" }),
    oauth({ accessTokenUrl: "https://u:private-3@id.test/token", authUrl: "https://id.test/authorize?prompt=login", clientId: "{{app}}", clientSecret: "{{mySecret}}" }),
    oauth({ grant_type: "password_credentials", accessTokenUrl: "https://id.test/token", clientId: "app", username: "private-ada", password: "private-4", addTokenTo: "queryParams" }),
    oauth({ accessToken: "private-5", addTokenTo: "header" }),
  ] }));
  const [program, person, password, typed] = plan.requests.map((request) => request.auth);
  assert.deepEqual(program, { ...emptyAuth(), type: "oauth2", grant: "clientCredentials", tokenUrl: "{{id}}/token", clientId: "app", clientSecret: "{{clientSecret}}", scope: "read write", clientIn: "body" });
  assert.deepEqual(person, { ...emptyAuth(), type: "oauth2", grant: "authorizationCode", authUrl: "https://id.test/authorize?prompt=login", tokenUrl: "https://id.test/token", clientId: "{{app}}", clientSecret: "{{mySecret}}" });
  assert.deepEqual([password!.grant, password!.username, password!.password], ["password", "{{username}}", "{{password}}"]);
  assert.deepEqual([typed!.type, typed!.token], ["bearer", "{{token}}"]);
  assert.ok(!JSON.stringify(plan).includes("private-"));
  assert.ok(plan.warnings.some((warning) => /Authorization header/.test(warning)));
});

test("prototype properties cannot pollute globals and long names are clipped as literal data", () => {
  const input = '{"info":{"name":"<script>literal</script>","schema":"https://schema.getpostman.com/json/collection/v2.1.0/collection.json"},"__proto__":{"polluted":true},"variable":[{"key":"constructor","value":"bad"},{"key":"__proto__","value":"bad"}],"item":[{"name":"__proto__","request":{"method":"POST","url":"https://example.test","body":{"mode":"raw","raw":"{\\"__proto__\\":{\\"polluted\\":true},\\"constructor\\":1,\\"name\\":\\"safe\\"}","options":{"raw":{"language":"json"}}}}}]}';
  const plan = parsePostman(input);
  assert.equal(({} as { polluted?: boolean }).polluted, undefined);
  assert.equal(plan.name, "<script>literal</script>");
  assert.deepEqual(JSON.parse(plan.requests[0]!.body.text), { name: "safe" });
  const long = parse(collection({ item: [{ name: "x".repeat(1000), request: { method: "GET", url: "https://example.test" } }] }));
  assert.equal(long.requests[0]!.name.length, 120);
  assert.ok(long.counts.truncated > 0);
});

test("invalid and oversized collections fail plainly; excessive requests, nesting and fields are bounded", () => {
  assert.throws(() => parsePostman(" ".repeat(IMPORT_TEXT_LIMIT + 1)), /over 5 MB/);
  assert.throws(() => parsePostman("[".repeat(201) + "0" + "]".repeat(201)), /more than 200 levels/);
  assert.throws(() => parse(collection({ item: Array.from({ length: 2001 }, (_, i) => ({ name: `${i}`, request: "https://example.test" })) })), /more than 2,000 requests/);
  assert.throws(() => parse({ info: { schema: "https://schema.getpostman.com/json/collection/v1.0.0/collection.json" }, item: [] }), /v2.0 or v2.1/);
  assert.throws(() => parse(collection({ item: [] })), /No supported HTTP requests/);
  assert.throws(() => parsePostman("{ secret-input-sentinel"), (error: unknown) => error instanceof Error && !error.message.includes("secret-input-sentinel"));
  const plan = parse(collection({ item: [{ request: { method: "TRACE", url: "https://example.test" } }, { request: "https://example.test" }] }));
  assert.equal(plan.requests.length, 1);
  assert.equal(plan.counts.unsupported, 1);
});

test("structured Postman query fields encode literal spans and preserve variable placeholders through resolution", () => {
  const plan = parse(collection({ item: [{ request: { method: "GET", url: { raw: "https://example.test/pets", query: [
    { key: "q", value: "a&b#c" }, { key: "name&= #界", value: "a&{{phrase}}#界%2F" }, { key: "off", value: "not included", disabled: true },
  ] } } }] }));
  const request = plan.requests[0]!;
  const result = resolveRequest({ ...request, url: withQuery(request.url, request.params) }, (key) => key === "phrase" ? "ready" : undefined);
  const url = new URL(result.input.url);
  assert.equal(url.searchParams.get("q"), "a&b#c");
  assert.equal(url.searchParams.get("name&= #界"), "a&ready#界%2F");
  assert.equal(url.searchParams.has("off"), false);
  assert.equal(url.hash, "");
  assert.equal([...url.searchParams].length, 2);
  assert.match(request.params[1]!.value, /\{\{phrase\}\}/);
});

test("raw URL-derived query rows keep their existing URI encoding", () => {
  const original = "https://example.test/pets?q=a%26b%23c&name%26%3D%20%23%E7%95%8C=%E7%95%8C%252F";
  const plan = parse(collection({ item: [{ request: { method: "GET", url: original } }] }));
  const request = plan.requests[0]!;
  const result = resolveRequest({ ...request, url: withQuery(request.url, request.params) }, () => undefined);
  assert.equal(result.input.url, original);
  const url = new URL(result.input.url);
  assert.equal(url.searchParams.get("q"), "a&b#c");
  assert.equal(url.searchParams.get("name&= #界"), "界%2F");
});

test("dynamic placeholders preserve send-time generation and unsupported ones remain visibly missing", () => {
  const plan = parse(collection({ item: [{ request: { method: "GET", url: "https://example.test/{{$randomUUID}}/{{$unknownDynamic}}" } }] }));
  assert.equal(plan.variables.some((variable) => variable.key === "$randomUUID"), false);
  assert.deepEqual(plan.variables.find((variable) => variable.key === "$unknownDynamic"), { key: "$unknownDynamic", value: "", secret: false, enabled: false });
  const lookup = variableLookup({ id: "fixture", name: plan.name, order: 0, variables: plan.variables.map((variable, index) => ({ ...variable, id: String(index) })) }, {});
  const request = plan.requests[0]!;
  const resolved = resolveRequest({ ...request, url: withQuery(request.url, request.params) }, lookup);
  assert.match(resolved.input.url, /^https:\/\/example\.test\/[0-9a-f-]{36}\/\{\{\$unknownDynamic\}\}$/);
  assert.deepEqual(resolved.missing, ["$unknownDynamic"]);
  assert.ok(plan.warnings.some((warning) => warning.includes("Unsupported dynamic variables need manual values")));
});

test("scripts come only when asked for, in the order Postman runs them", () => {
  const value = collection({
    event: [{ listen: "prerequest", script: { exec: ["pm.environment.set('a', 1);"] } }, { listen: "test", script: { exec: "pm.test('top', () => {});" } }],
    item: [
      {
        name: "Pets",
        event: [{ listen: "prerequest", script: { exec: ["console.log('folder');"] } }],
        item: [{ name: "List", event: [{ listen: "test", script: { exec: ["pm.test('mine', () => pm.response.to.have.status(200));"] } }], request: { method: "GET", url: "https://example.test/pets" } }],
      },
      { name: "Plain", request: { method: "GET", url: "https://example.test/plain" } },
    ],
  });
  const without = parsePostman(JSON.stringify(value));
  assert.equal(without.counts.scripts, 2);
  assert.ok(without.requests.every((request) => request.preScript === undefined && request.testScript === undefined));
  assert.ok(without.warnings.includes("Scripts were not imported."));

  const withThem = parsePostman(JSON.stringify(value), { scripts: true });
  const list = withThem.requests.find((request) => request.name === "List")!;
  assert.equal(list.preScript, "// From the collection\npm.environment.set('a', 1);\n\n// From the folder \"Pets\"\nconsole.log('folder');");
  assert.equal(list.testScript, "// From the collection\npm.test('top', () => {});\n\n// From this request\npm.test('mine', () => pm.response.to.have.status(200));");
  const plain = withThem.requests.find((request) => request.name === "Plain")!;
  assert.equal(plain.preScript, "// From the collection\npm.environment.set('a', 1);");
  assert.ok(!withThem.warnings.includes("Scripts were not imported."));
  assert.ok(withThem.warnings.some((warning) => warning.includes("read them first")));
});

test("what Export writes for Postman can be imported here again as it was", () => {
  const nodes = {
    f: { kind: "folder", name: "Pets", parentId: null, order: 1 },
    a: {
      kind: "request", name: "Add a pet", parentId: "f", order: 1, method: "POST", url: "{{baseUrl}}/pets?dry=1", auth: { type: "bearer", token: "{{petToken}}" }, preScript: "console.log('before');",
      params: [{ key: "dry", value: "1", enabled: true }, { key: "slow", value: "1", enabled: false }], headers: [{ key: "X-Trace", value: "{{$guid}}", enabled: true }], body: { mode: "json", text: '{\n  "name": "Rex"\n}' },
    },
    b: { kind: "request", name: "Ask", parentId: "f", order: 2, method: "POST", url: "https://api.example.test/graphql", auth: { type: "none" }, body: { mode: "graphql", query: "query ($id: ID) { pet(id: $id) { name } }", variables: '{\n  "id": 5\n}' } },
    c: { kind: "request", name: "Upload", parentId: null, order: 2, method: "PUT", url: "https://api.example.test/file", auth: { type: "apiKey", key: "x-key", value: "{{key}}", in: "query" }, body: { mode: "multipart", form: [{ key: "note", value: "hello", enabled: true }, { key: "doc", kind: "file", fileName: "docs/plan.pdf", enabled: true }] } },
  };
  const oauth = { ...emptyAuth(), type: "oauth2", grant: "authorizationCode", authUrl: "https://id.test/a", tokenUrl: "https://id.test/t", clientId: "app", clientSecret: "{{s}}", scope: "read", audience: "pets", clientIn: "body" };
  const again = parsePostman(JSON.stringify(postmanCollection({ o: { kind: "request", name: "Mine", parentId: null, order: 1, method: "GET", url: "https://example.test", auth: oauth } }, { name: "Shop" }).collection));
  assert.deepEqual(again.requests[0]!.auth, oauth);
  const plan = parsePostman(JSON.stringify(postmanCollection(nodes, { name: "Shop" }).collection), { scripts: true });
  assert.equal(plan.name, "Shop");
  assert.deepEqual(plan.folders.map(({ name }) => name), ["Pets"]);
  // Requests outside a folder come first, as in any collection's import.
  const [upload, add, ask] = plan.requests;
  assert.equal(withQuery(add!.url, add!.params), "{{baseUrl}}/pets?dry=1");
  assert.deepEqual(add!.params.map(({ key, value, enabled }) => [key, value, enabled]), [["dry", "1", true], ["slow", "1", false]]);
  assert.deepEqual([add!.name, add!.method, add!.auth.type, add!.auth.token, add!.body.mode, add!.body.text], ["Add a pet", "POST", "bearer", "{{petToken}}", "json", '{\n  "name": "Rex"\n}']);
  assert.deepEqual(add!.headers.map(({ key, value }) => [key, value]), [["X-Trace", "{{$guid}}"]]);
  assert.equal(add!.preScript, "// From this request\nconsole.log('before');");
  assert.deepEqual([ask!.auth.type, ask!.body.mode, ask!.body.query, ask!.body.variables], ["none", "graphql", "query ($id: ID) { pet(id: $id) { name } }", '{\n  "id": 5\n}']);
  assert.deepEqual([upload!.method, upload!.auth.type, upload!.auth.key, upload!.auth.value, upload!.auth.in], ["PUT", "apiKey", "x-key", "{{key}}", "query"]);
  assert.deepEqual(upload!.body.form.map(({ key, value, kind, fileName }) => [key, value, kind, fileName]), [["note", "hello", undefined, undefined], ["doc", "", "file", "plan.pdf"]]);
});

test("a GraphQL body's variables can be text or an object, and are skipped when they're neither", () => {
  const graphql = (variables: unknown) => {
    const plan = parse(collection({ item: [{ name: "Ask", request: { method: "POST", url: "https://api.example.test/graphql", body: { mode: "graphql", graphql: { query: "{ pets }", variables } } } }] }));
    return { ...plan.requests[0]!.body, warnings: plan.warnings };
  };
  assert.equal(graphql({ n: 1 }).variables, '{\n  "n": 1\n}');
  assert.equal(graphql("").variables, "");
  const odd = graphql("{{all}}");
  assert.equal(odd.variables, "");
  assert.ok(odd.warnings.includes("GraphQL variables that aren't valid JSON were skipped."));
});

test("a response saved with a request becomes its example, without cookies or keys", () => {
  const response = (code: number, body: string, header: unknown[] = []) => ({ name: `A ${code}`, code, status: "x", header, body });
  const one = (saved: unknown[]) => parse(collection({ item: [{ name: "Pet", request: { method: "GET", url: "{{baseUrl}}/pet" }, response: saved }] }));
  const plan = one([
    response(404, '{"error":"none"}'),
    { ...response(200, '{"name":"Milo","token":"must-not-stay"}', [{ key: "Set-Cookie", value: "sid=must-not-stay" }, { key: "X-Api-Key", value: "must-not-stay" }, { key: "Content-Encoding", value: "gzip" }, { key: "X-Total", value: "1" }]), _postman_previewlanguage: "json" },
  ]);
  const { example } = plan.requests[0]!;
  assert.deepEqual([example?.status, example?.headers, JSON.parse(example!.body)], [200, [["Content-Type", "application/json"], ["X-Total", "1"]], { name: "Milo", token: "example" }]);
  assert.ok(!JSON.stringify(plan).includes("must-not-stay"));
  assert.deepEqual(plan.variables.map(({ key }) => key), ["baseUrl"]);
  assert.equal(one([response(500, "plain words")]).requests[0]?.example?.body, "plain words");
  for (const none of [[], [response(0, "")], [response(101, "")], ["text"], [response(200, "x".repeat(300 * 1024))].map((big) => ({ ...big, code: 99 }))]) assert.equal(one(none).requests[0]?.example, undefined);
});

test("every response saved with a request comes, the good one first, and goes back as it came", () => {
  const response = (name: string, code: number, body: string) => ({ name, code, status: "", header: [], body });
  const saved = [response("No such pet", 404, '{"error":"none"}'), response("200 OK", 200, '{"id":1}'), response("404 Not Found", 404, ""), response("Broken", 0, "")];
  const [pet] = parse(collection({ item: [{ name: "Pet", request: { method: "GET", url: "{{baseUrl}}/pet" }, response: saved }] })).requests;
  assert.deepEqual([pet?.example, ...(pet?.others ?? [])].map((one) => [one?.name, one?.status]), [["OK", 200], ["No such pet", 404], ["Not Found", 404]]);
});

test("a response that can't be gone through isn't kept as it came", () => {
  const rows = Array.from({ length: 256 }, () => Array.from({ length: 200 }, () => 0));
  for (const body of [JSON.stringify({ rows, token: "must-not-stay" }), JSON.stringify({ token: "must-not-stay", long: "x".repeat(300 * 1024) }), "https://me:must-not-stay@example.test/file"]) {
    const plan = parse(collection({ item: Array.from({ length: 8 }, (_, i) => ({ name: `Pet ${i}`, request: { method: "GET", url: "{{baseUrl}}/pet" }, response: [{ name: "A 200", code: 200, header: [], body }] })) }));
    assert.equal(plan.requests.length, 8);
    assert.ok(!JSON.stringify(plan).includes("must-not-stay"), body.slice(0, 40));
  }
});

test("an example goes out to Postman and comes back", () => {
  const example = { status: 201, statusText: "Created", headers: [["Content-Type", "application/json"]], body: '{\n  "id": 7\n}', bodyEncoding: "text" };
  const { collection: made } = postmanCollection({ a: { kind: "request", name: "New", method: "POST", url: "{{baseUrl}}/pets", example } }, { name: "Pets" });
  assert.deepEqual(parsePostman(JSON.stringify(made)).requests[0]?.example, example);
});
