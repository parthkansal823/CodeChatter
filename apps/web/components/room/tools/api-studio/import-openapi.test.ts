/** Exercise real API documents and hostile inputs without creating a browser, network request or shared Yjs document. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { resolveRequest, withQuery } from "../../../../../../packages/contracts/src/http-studio/request";
import { IMPORT_TEXT_LIMIT, ImportBuilder, importUrl, parseOpenApi, secretName } from "./import-openapi";

const openApi = (extra: Record<string, unknown> = {}) => ({ openapi: "3.1.0", info: { title: "Pet service", version: "1" }, paths: { "/health": { get: { summary: "Health" } } }, ...extra });
const parse = (value: unknown) => parseOpenApi(JSON.stringify(value));

test("OpenAPI 3.1: tags, server defaults, path/query rows, local schemas and security", () => {
  const plan = parse(openApi({
    servers: [{ url: "https://{region}.example.test/{version}", variables: { region: { default: "api" }, version: { default: "v1" } } }],
    tags: [{ name: "Pets" }, { name: "Admin" }],
    security: [{ Bearer: [] }],
    components: {
      securitySchemes: { Bearer: { type: "http", scheme: "bearer" }, Key: { type: "apiKey", in: "header", name: "X-API-Key" } },
      parameters: { Limit: { in: "query", name: "limit", required: false, schema: { type: "integer", default: 10 } } },
      schemas: { Pet: { type: "object", properties: { name: { type: "string", example: "Milo" }, age: { type: "integer" }, active: { type: "boolean" }, password: { type: "string", example: "must-not-survive" }, id: { type: "string", readOnly: true } } } },
    },
    paths: {
      "/pets/{petId}": {
        parameters: [{ name: "petId", in: "path", required: true, schema: { type: "string", default: "42" } }, { $ref: "#/components/parameters/Limit" }],
        get: { summary: "Read a pet", tags: ["Pets"], parameters: [{ name: "filter", in: "query", required: true, example: "active" }] },
        post: { operationId: "updatePet", tags: ["Pets", "Admin"], security: [{ Key: [] }], requestBody: { content: { "application/json": { schema: { $ref: "#/components/schemas/Pet" } } } } },
      },
    },
  }));
  assert.equal(plan.format, "openapi");
  assert.deepEqual(plan.folders.map((folder) => folder.name), ["Pets", "Admin"]);
  assert.equal(plan.requests.length, 2);
  const [get, post] = plan.requests;
  assert.equal(get!.name, "Read a pet");
  assert.equal(get!.url, "{{baseUrl}}/pets/{{petId}}");
  assert.deepEqual(get!.params, [{ key: "limit", value: "10", enabled: false }, { key: "filter", value: "active", enabled: true }]);
  assert.equal(get!.auth.type, "bearer");
  assert.equal(get!.auth.token, "{{token}}");
  assert.equal(post!.name, "updatePet");
  assert.equal(post!.body.mode, "json");
  assert.deepEqual(JSON.parse(post!.body.text), { name: "Milo", age: 0, active: false, password: "{{password}}" });
  assert.deepEqual(post!.headers, [{ key: "X-API-Key", value: "{{Key}}", enabled: true }]);
  assert.equal(plan.variables.find((variable) => variable.key === "baseUrl")!.value, "https://api.example.test/v1");
  assert.equal(plan.variables.find((variable) => variable.key === "petId")!.value, "42");
  assert.equal(plan.variables.find((variable) => variable.key === "token")!.secret, true);
  assert.ok(!JSON.stringify(plan).includes("must-not-survive"));
});

test("OpenAPI 3.0: examples precede schema, operation parameters override path defaults and noauth clears inheritance", () => {
  const plan = parse(openApi({ openapi: "3.0.3", security: [{ Basic: [] }], components: { securitySchemes: { Basic: { type: "http", scheme: "basic" } }, examples: { Pet: { value: { name: "example", token: "discard-me" } } } }, paths: {
    "/pets": { parameters: [{ in: "query", name: "q", required: true, example: "old" }], post: { security: [], parameters: [{ in: "query", name: "q", example: "new" }], requestBody: { content: { "application/json": { examples: { first: { $ref: "#/components/examples/Pet" } }, schema: { type: "object", properties: { ignored: { type: "boolean" } } } } } } } },
  } }));
  const request = plan.requests[0]!;
  assert.equal(request.name, "POST /pets");
  assert.equal(request.auth.type, "none");
  assert.deepEqual(request.params, [{ key: "q", value: "new", enabled: false }]);
  assert.deepEqual(JSON.parse(request.body.text), { name: "example", token: "{{token}}" });
  assert.equal(plan.variables.find((variable) => variable.key === "baseUrl")!.value, "");
  assert.ok(!JSON.stringify(plan).includes("discard-me"));
});

test("Swagger 2.0: base URL, basic auth, body references, URL-encoded and multipart text fields", () => {
  const plan = parse({ swagger: "2.0", info: { title: "Legacy pets", version: "1" }, host: "legacy.example.test", basePath: "/v2", schemes: ["https"], securityDefinitions: { Basic: { type: "basic" } }, security: [{ Basic: [] }], definitions: { Pet: { type: "object", properties: { name: { type: "string", default: "Nora" } } } }, paths: {
    "/pets": { post: { parameters: [{ in: "body", name: "pet", schema: { $ref: "#/definitions/Pet" } }] } },
    "/form": { post: { parameters: [{ in: "formData", name: "name", type: "string", default: "Nora" }] } },
    "/upload": { post: { consumes: ["multipart/form-data"], parameters: [{ in: "formData", name: "caption", type: "string", default: "Photo" }, { in: "formData", name: "file", type: "file" }] } },
  } });
  assert.equal(plan.format, "swagger");
  assert.equal(plan.variables.find((variable) => variable.key === "baseUrl")!.value, "https://legacy.example.test/v2");
  assert.equal(plan.requests[0]!.auth.type, "basic");
  assert.equal(plan.requests[0]!.auth.username, "{{username}}");
  assert.deepEqual(JSON.parse(plan.requests[0]!.body.text), { name: "Nora" });
  assert.deepEqual(plan.requests[1]!.body.form, [{ key: "name", value: "Nora", enabled: true }]);
  assert.equal(plan.requests[2]!.body.mode, "multipart");
  assert.deepEqual(plan.requests[2]!.body.form, [{ key: "caption", value: "Photo", enabled: true }, { key: "file", value: "", enabled: true, kind: "file" }]);
  assert.deepEqual(plan.requests[2]!.headers, []);
  assert.equal(plan.counts.files, 1);
});

test("OpenAPI 3: a multipart body's files, several of one field and each part's own type", () => {
  const plan = parse({ openapi: "3.1.0", info: { title: "Files" }, paths: { "/upload": { post: { requestBody: { content: { "multipart/form-data": {
    schema: { type: "object", properties: { title: { type: "string", example: "Plan" }, photo: { type: "string", format: "binary" }, scans: { type: "array", items: { type: "string", contentMediaType: "image/png" } }, meta: { type: "string", default: "{}" }, any: { type: "string", format: "binary" } } },
    encoding: { photo: { contentType: "image/jpeg" }, meta: { contentType: "application/json" }, any: { contentType: "image/png, image/jpeg" } },
  } } } } } } });
  assert.equal(plan.requests[0]!.body.mode, "multipart");
  assert.deepEqual(plan.requests[0]!.body.form, [
    { key: "title", value: "Plan", enabled: true },
    { key: "photo", value: "", enabled: true, kind: "file", contentType: "image/jpeg" },
    { key: "scans", value: "", enabled: true, kind: "file" },
    { key: "meta", value: "{}", enabled: true, contentType: "application/json" },
    { key: "any", value: "", enabled: true, kind: "file" },
  ]);
  assert.equal(plan.counts.files, 3);
  assert.ok(plan.warnings.some((warning) => /Choose them in the Body tab/.test(warning)));
});

test("YAML uses the existing pure parser and rejects aliases, duplicate keys, tags and extra documents", () => {
  const plan = parseOpenApi("openapi: 3.1.0\ninfo:\n  title: YAML pets\npaths:\n  /pets:\n    get:\n      summary: Read pets\n");
  assert.equal(plan.name, "YAML pets");
  assert.equal(plan.requests[0]!.name, "Read pets");
  for (const input of ["openapi: 3.1.0\n---\npaths: {}", "a: &a [*a]", "a: !arbitrary value", "openapi: 3.1.0\nopenapi: 3.0.0"]) assert.throws(() => parseOpenApi(input), /not valid JSON or YAML/);
});

test("BOM-prefixed JSON parses and a server template without defaults leaves baseUrl wholly blank", () => {
  const plan = parseOpenApi("\uFEFF" + JSON.stringify(openApi({ servers: [{ url: "https://{region}.example.test/v1", variables: {} }] })));
  assert.equal(plan.variables.find((variable) => variable.key === "baseUrl")!.value, "");
  assert.ok(plan.warnings.some((warning) => /no default/.test(warning)));
});

test("a small local-reference DAG cannot expand huge leaf strings before the output budget is checked", () => {
  const schemas: Record<string, unknown> = { S16: { type: "string", example: "x".repeat(65_536) } };
  for (let i = 15; i >= 0; i--) schemas[`S${i}`] = { type: "object", properties: { left: { $ref: `#/components/schemas/S${i + 1}` }, right: { $ref: `#/components/schemas/S${i + 1}` } } };
  const input = openApi({ components: { schemas }, paths: { "/huge": { post: { requestBody: { content: { "application/json": { schema: { $ref: "#/components/schemas/S0" } } } } } } } });
  assert.throws(() => parse(input), /too much expansion/);
});

test("local cycles and deep reference chains stop; remote refs and examples are counted without fetching", () => {
  const oldFetch = globalThis.fetch;
  globalThis.fetch = (() => { throw new Error("Import performed network IO"); }) as typeof fetch;
  try {
    const plan = parse(openApi({ components: { schemas: { Loop: { type: "object", properties: { next: { $ref: "#/components/schemas/Loop" } } }, A: { $ref: "#/components/schemas/B" }, B: { $ref: "#/components/schemas/A" } } }, paths: {
      "/loop": { post: { requestBody: { content: { "application/json": { schema: { $ref: "#/components/schemas/Loop" } } } } } },
      "/remote": { $ref: "https://never-fetch.invalid/api.json#/paths/pet" },
      "/remote-body": { post: { requestBody: { content: { "application/json": { examples: { remote: { externalValue: "https://never-fetch.invalid/example" } }, schema: { $ref: "https://never-fetch.invalid/schema.json" } } } } } },
      "/pure-cycle": { post: { requestBody: { content: { "application/json": { schema: { $ref: "#/components/schemas/A" } } } } } },
    } }));
    assert.deepEqual(JSON.parse(plan.requests[0]!.body.text), { next: null });
    assert.ok(plan.counts.cycles >= 2);
    assert.equal(plan.counts.remoteRefs, 3);
    assert.ok(plan.warnings.some((warning) => /never fetches/.test(warning)));
    const schemas: Record<string, unknown> = {};
    for (let i = 0; i < 100; i++) schemas[`S${i}`] = i === 99 ? { type: "string" } : { $ref: `#/components/schemas/S${i + 1}` };
    const deep = parse(openApi({ components: { schemas }, paths: { "/deep": { post: { requestBody: { content: { "application/json": { schema: { $ref: "#/components/schemas/S0" } } } } } } } }));
    assert.equal(deep.requests[0]!.body.text, "null");
    assert.ok(deep.counts.cycles > 0);
  } finally { globalThis.fetch = oldFetch; }
});

test("prototype-shaped names and refs do not mutate prototypes; examples stay plain data", () => {
  const input = '{"openapi":"3.1.0","info":{"title":"<img src=x onerror=alert(1)>"},"__proto__":{"polluted":true},"components":{"schemas":{"constructor":{"type":"string"}}},"paths":{"/pets":{"post":{"requestBody":{"content":{"application/json":{"example":{"__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}},"name":"<script>text</script>"}}}}}},"/unsafe":{"$ref":"#/__proto__"}}}';
  const plan = parseOpenApi(input);
  assert.equal(({} as { polluted?: boolean }).polluted, undefined);
  assert.deepEqual(JSON.parse(plan.requests[0]!.body.text), { name: "<script>text</script>" });
  assert.equal(plan.name, "<img src=x onerror=alert(1)>");
  assert.ok(plan.counts.unsupported >= 3);
});

test("size, nesting, request-count and expansion limits have safe actionable errors", () => {
  assert.throws(() => parseOpenApi(" ".repeat(IMPORT_TEXT_LIMIT + 1)), /over 5 MB/);
  assert.throws(() => parseOpenApi("界".repeat(Math.floor(IMPORT_TEXT_LIMIT / 3) + 1)), /over 5 MB/);
  assert.throws(() => parseOpenApi("[".repeat(201) + "0" + "]".repeat(201)), /more than 200 levels/);
  const paths: Record<string, unknown> = {};
  for (let i = 0; i < 2001; i++) paths[`/p${i}`] = { get: {} };
  assert.throws(() => parse(openApi({ paths })), /more than 2,000 requests/);
  const schema = { type: "object", properties: Object.fromEntries(Array.from({ length: 1000 }, (_, i) => [`field${i}`, { type: "string" }])) };
  const repeated = Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`/p${i}`, { post: { requestBody: { content: { "application/json": { schema: { $ref: "#/components/schemas/Huge" } } } } } }]));
  assert.throws(() => parse(openApi({ components: { schemas: { Huge: schema } }, paths: repeated })), /too much expansion|expanded import is too large/);
  assert.throws(() => parseOpenApi("{ secret-input-sentinel"), (error: unknown) => error instanceof Error && !error.message.includes("secret-input-sentinel"));
});

test("URL credentials and known secret query/header values are discarded, not copied into a plan", () => {
  const builder = new ImportBuilder("URLs", "openapi");
  const parsed = importUrl(builder, "https://alice:literal-password@example.test/path?token=literal-token&q=public#fragment");
  assert.equal(parsed.url, "https://example.test/path");
  assert.deepEqual(parsed.params, [{ key: "token", value: "{{token}}", enabled: true }, { key: "q", value: "public", enabled: true }]);
  assert.ok(!JSON.stringify(builder.finish()).includes("literal-"));
  const encoded = importUrl(builder, "https://example.test?%61%70%69%5f%6b%65%79=encoded-private&%74oken=encoded-token");
  assert.deepEqual(encoded.params.map((row) => row.value), ["{{api_key}}", "{{token}}"]);
  assert.ok(!JSON.stringify(builder.finish()).includes("encoded-private"));
  const server = parse(openApi({ servers: [{ url: "https://example.test/{apiKey}", variables: { apiKey: { default: "private-server-key" } } }] }));
  assert.equal(server.variables.find((variable) => variable.key === "baseUrl")!.value, "");
  assert.ok(!JSON.stringify(server).includes("private-server-key"));
});

test("invalid versions, missing operations, unsupported methods and missing refs are explicit", () => {
  assert.throws(() => parse({ openapi: "4.0", paths: {} }), /OpenAPI 3.0 or 3.1/);
  assert.throws(() => parse(openApi({ paths: {} })), /No supported HTTP operations/);
  const plan = parse(openApi({ paths: { "/health": { get: {} }, "/trace": { trace: {} }, "/missing": { $ref: "#/not-found" } } }));
  assert.equal(plan.requests.length, 1);
  assert.equal(plan.counts.unsupported, 2);
});

test("structured OpenAPI query literals retain delimiter, Unicode and percent semantics through the actual resolver", () => {
  const plan = parse(openApi({ servers: [{ url: "https://example.test" }], components: { securitySchemes: { Credential: { type: "apiKey", in: "query", name: "api key&=#" } } }, security: [{ Credential: [] }], paths: { "/pets": { get: { parameters: [
    { in: "query", name: "q", required: true, example: "a&b#c" },
    { in: "query", name: "name&= #界", required: true, example: "a&{{phrase}}#界%2F" },
  ] } } } }));
  const request = plan.requests[0]!;
  const resolved = resolveRequest({ ...request, url: withQuery(request.url, request.params) }, (key) => key === "phrase" ? "ready" : key === "Credential" ? "safe-api-value" : plan.variables.find((variable) => variable.key === key)?.value);
  const url = new URL(resolved.input.url);
  assert.equal(url.searchParams.get("q"), "a&b#c");
  assert.equal(url.searchParams.get("name&= #界"), "a&ready#界%2F");
  assert.equal(url.searchParams.get("api key&=#"), "safe-api-value");
  assert.equal(url.hash, "");
  assert.equal([...url.searchParams].length, 3);
  assert.equal(resolved.missing.length, 0);
  assert.match(request.params[1]!.value, /\{\{phrase\}\}/);
});

test("path baseUrl uses a unique alias without replacing the server variable", () => {
  for (const occupied of [false, true]) {
    const plan = parse(openApi({ servers: [{ url: "https://example.test" }], paths: {
      "/pets/{baseUrl}": { get: { parameters: [{ in: "path", name: "baseUrl", required: true, example: "abc", schema: { type: "string" } }] } },
      ...(occupied ? { "/other/{pathBaseUrl}/{pathBaseUrl2}": { get: {} } } : {}),
    } }));
    const request = plan.requests[0]!;
    const alias = occupied ? "pathBaseUrl3" : "pathBaseUrl";
    assert.equal(request.url, `{{baseUrl}}/pets/{{${alias}}}`);
    assert.equal(plan.variables.find((variable) => variable.key === "baseUrl")!.value, "https://example.test");
    assert.equal(plan.variables.find((variable) => variable.key === alias)!.value, "abc");
    const result = resolveRequest({ ...request, url: withQuery(request.url, request.params) }, (key) => plan.variables.find((variable) => variable.key === key)?.value);
    assert.equal(result.input.url, "https://example.test/pets/abc");
    assert.ok(plan.warnings.some((warning) => warning.includes(`renamed to ${alias}`)));
  }
});

test("a secret is told by its words, not by letters that happen to be in it", () => {
  for (const name of ["token", "apiToken", "access_token", "X-Auth-Token", "accesstoken", "key", "apiKey", "api_key", "X-API-Key", "APIKey", "secret", "client_secret", "password", "user-password", "pwd", "Authorization", "Cookie", "secretkey", "credentials"]) assert.equal(secretName(name), true, name);
  for (const name of ["keyword", "keywords", "monkey", "tokenize", "secretary", "cookies_per_box", "q", "name", "author", "city", "passenger"]) assert.equal(secretName(name), false, name);
});

test("YAML comes through the yaml package, and its hostile features are refused", () => {
  const plan = parseOpenApi(`openapi: 3.0.3
info: { title: From YAML, version: "1" }
servers: [{ url: "https://api.example.test/v1" }]
paths:
  /things:
    get: { summary: List things, parameters: [{ name: keyword, in: query, schema: { type: string, example: shoes } }] }
`);
  assert.equal(plan.name, "From YAML");
  assert.equal(plan.requests[0]!.name, "List things");
  assert.equal(plan.requests[0]!.params[0]!.value, "shoes", "a search word is not a secret");
  assert.throws(() => parseOpenApi("openapi: 3.0.3\nbomb: &a [1]\nmore: [*a, *a]\n"), /aliases/);
});

test("OAuth 2.0 comes with its addresses and the scopes an operation asks for", () => {
  const flows = { implicit: { authorizationUrl: "https://id.test/a", scopes: {} }, authorizationCode: { authorizationUrl: "https://id.test/authorize", tokenUrl: "/oauth/token", scopes: { "pets:read": "" } } };
  const auths = (schemes: unknown) => {
    const plan = parse(openApi({ servers: [{ url: "https://example.test" }], components: { securitySchemes: { Id: schemes } }, paths: { "/pets": { get: { security: [{ Id: ["pets:read", "pets:write"] }] } } } }));
    return { auth: plan.requests[0]!.auth, secret: plan.variables.find((variable) => variable.key === "clientSecret")?.secret, warnings: plan.warnings };
  };
  const person = auths({ type: "oauth2", flows });
  assert.equal(person.secret, true);
  assert.deepEqual([person.auth.type, person.auth.grant, person.auth.authUrl, person.auth.tokenUrl, person.auth.scope, person.auth.clientId, person.auth.clientSecret],
    ["oauth2", "authorizationCode", "https://id.test/authorize", "{{baseUrl}}/oauth/token", "pets:read pets:write", "{{clientId}}", "{{clientSecret}}"]);
  assert.equal(auths({ type: "oauth2", flows: { ...flows, clientCredentials: { tokenUrl: "https://id.test/token" } } }).auth.grant, "clientCredentials");
  const implicit = auths({ type: "oauth2", flows: { implicit: flows.implicit } });
  assert.equal(implicit.auth.type, "none");
  assert.ok(implicit.warnings.some((warning) => /Unsupported security/.test(warning)));

  const swagger = parse({ swagger: "2.0", info: { title: "Old", version: "1" }, host: "example.test", schemes: ["https"], securityDefinitions: { Id: { type: "oauth2", flow: "application", tokenUrl: "https://id.test/token", scopes: {} } },
    paths: { "/pets": { get: { security: [{ Id: [] }] } } } });
  assert.deepEqual([swagger.requests[0]!.auth.grant, swagger.requests[0]!.auth.tokenUrl], ["clientCredentials", "https://id.test/token"]);
});

test("an operation's first good response becomes its example, and adds nothing to the environment", () => {
  const Pet = { type: "object", properties: { id: { type: "integer", readOnly: true }, name: { type: "string" }, born: { type: "string", format: "date" }, pin: { type: "string", writeOnly: true }, token: { type: "string", example: "must-not-stay" }, tags: { type: "array", items: { type: "string", enum: ["good", "loud"] } } } };
  const json = (schema: unknown, more = {}) => ({ content: { "application/json": { schema, ...more } } });
  const plan = parse(openApi({
    components: { schemas: { Pet, Node: { type: "object", properties: { next: { $ref: "#/components/schemas/Node" } } } } },
    paths: {
      "/pets": {
        get: { responses: { 404: json(Pet), 200: json({ type: "array", items: { $ref: "#/components/schemas/Pet" } }) } },
        post: { requestBody: json({ $ref: "#/components/schemas/Pet" }), responses: { 201: json({}, { example: { id: 7, name: "Milo" } }) } },
        delete: { responses: { 204: { description: "Gone" } } },
      },
      "/photo": { get: { responses: { 200: { content: { "image/png": {} } } } } },
      "/loop": { get: { responses: { default: json({ $ref: "#/components/schemas/Node" }) } } },
      "/none": { get: {} },
    },
  }));
  const [list, create, remove, photo, loop, none] = plan.requests.map(({ example }) => example);
  assert.deepEqual({ ...list, body: JSON.parse(list!.body) as unknown }, {
    status: 200, statusText: "OK", headers: [["Content-Type", "application/json"]], bodyEncoding: "text",
    body: [{ id: 1, name: "text", born: "2026-01-31", token: "example", tags: ["good"] }],
  });
  assert.deepEqual([create?.status, JSON.parse(create!.body)], [201, { id: 7, name: "Milo" }]);
  assert.deepEqual([remove?.status, remove?.body, remove?.headers], [204, "", []]);
  assert.equal(photo, undefined);
  assert.deepEqual(JSON.parse(loop!.body), { next: null });
  assert.equal(none, undefined);
  // The request it's sent with still has what a request has.
  assert.deepEqual(JSON.parse(plan.requests[1]!.body.text), { name: "", born: "", pin: "", token: "{{token}}", tags: ["good"] });
  assert.deepEqual(plan.variables.map(({ key }) => key).sort(), ["baseUrl", "token"]);
  assert.equal(plan.counts.cycles, 0);
  assert.ok(!JSON.stringify(plan).includes("must-not-stay"));
});

test("an operation's errors come beside its good answer, each with what it's called", () => {
  const error = (example: unknown) => ({ "application/json": { example } });
  const responses = {
    200: { description: "A pet", content: error({ id: 1 }) },
    404: { description: "No such pet.\nIt may have been removed.", content: error({ error: "none" }) },
    401: { description: "" },
    500: { content: { "text/html": {} } },
    429: { description: "Slow down", content: error({ token: "must-not-stay", wait: "{{seconds}}" }) },
    default: { description: "Anything else", content: error({}) },
  };
  const plan = parse(openApi({ servers: [{ url: "https://api.example.test" }], paths: { "/pet": { get: { responses } }, "/plain": { get: { responses: { 200: {} } } } } }));
  const [pet, plain] = plan.requests;
  assert.deepEqual([pet?.example?.name, pet?.example?.status], [undefined, 200]);
  assert.deepEqual(pet?.others?.map(({ name, status, body }) => [name, status, body && JSON.parse(body)]), [["", 401, ""], ["No such pet", 404, { error: "none" }], ["Slow down", 429, { token: "example", wait: "{{seconds}}" }]]);
  assert.equal(plain?.others, undefined);
  // An example is data: a name in it isn't one to fill in before sending.
  assert.deepEqual(plan.variables.map(({ key }) => key), ["baseUrl"]);
});

test("errors never take the room of a later request's good answer", () => {
  const large = { content: { "application/json": { schema: { $ref: "#/components/schemas/Large" } } } };
  const schemas = { Large: { example: { text: Array.from({ length: 60 }, () => "x".repeat(4_000)) } } };
  const small = { content: { "application/json": { example: { ok: true } } } };
  const paths = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`/p${i}`, { get: { responses: { 200: small, 400: large, 404: large, 500: large } } }]));
  const plan = parse(openApi({ components: { schemas }, paths }));
  assert.ok(plan.requests.every(({ example }) => example && JSON.parse(example.body).ok));
  assert.ok(plan.requests.some(({ others }) => !others || others.length < 3));
});

test("Swagger 2's examples come too", () => {
  const plan = parse({ swagger: "2.0", info: { title: "Old" }, host: "api.example.test", paths: { "/a": { get: { responses: { 200: { examples: { "application/json": { ok: true } } } } } }, "/b": { get: { responses: { 200: { schema: { type: "object", properties: { ok: { type: "boolean" } } } } } } } } });
  assert.deepEqual(plan.requests.map(({ example }) => JSON.parse(example!.body) as unknown), [{ ok: true }, { ok: false }]);
});

test("a document with too much for its examples is still imported", () => {
  // Each level is ten times the one below: far more than there's a budget for.
  const schemas = Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`L${i}`, { type: "object", properties: Object.fromEntries(Array.from({ length: 10 }, (_, k) => [`p${k}`, i ? { $ref: `#/components/schemas/L${i - 1}` } : { type: "string" }])) }]));
  const response = { responses: { 200: { content: { "application/json": { schema: { $ref: "#/components/schemas/L8" } } } } } };
  const plan = parse(openApi({ components: { schemas }, paths: { "/first": { get: { responses: { 200: { content: { "application/json": { example: { ok: 1 } } } } } } }, "/big": { get: response }, "/after": { get: response } } }));
  assert.deepEqual(plan.requests.map(({ example }) => Boolean(example)), [true, false, false]);
  assert.ok(plan.warnings.includes("Some example responses were left out: there are too many to bring along."));
});
