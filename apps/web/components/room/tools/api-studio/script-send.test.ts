/** pm.sendRequest: Postman's shapes read into what's sent, the cookie jar, what the console says, and a whole script that sends (the worker's own code, in a context of its own). */
import assert from "node:assert/strict";
import { test } from "node:test";
import vm from "node:vm";

import { resolveRequest, type HttpSendInput, type HttpSendResult } from "@codechatter/contracts";

import { applySetCookies, type StudioCookie } from "./cookies";
import { readScriptRequest, scriptSender, type ScriptAnswer } from "./script-send";
import { workerSource } from "./script-worker-source";
import { logsOf, readResult, type ScriptInput } from "./scripts";

const sent = (raw: unknown) => resolveRequest(readScriptRequest(raw), () => undefined).input;
const answered = (patch: Partial<Extract<HttpSendResult, { ok: true }>> = {}): HttpSendResult => ({
  ok: true, target: "sandbox", status: 200, statusText: "OK", headers: [["content-type", "application/json"]], body: '{"token":"t-1"}', bodyEncoding: "text", size: 15, truncated: false, timing: { totalMs: 12, firstByteMs: 10 }, ...patch,
});

test("an address, or Postman's object, is what's sent", () => {
  assert.deepEqual(sent("https://a.example/x"), { method: "GET", url: "https://a.example/x", headers: [], body: null });
  assert.deepEqual(sent({ url: "https://a.example", method: "post", header: { "Content-Type": "application/json", "X-N": 1 }, body: { mode: "raw", raw: '{"a":1}' } }), {
    method: "POST", url: "https://a.example", headers: [{ name: "Content-Type", value: "application/json" }, { name: "X-N", value: "1" }], body: '{"a":1}',
  });
  assert.deepEqual(sent({ url: "https://a.example", header: [{ key: "A", value: "1" }, { key: "B", value: "2", disabled: true }, "C: 3"] }).headers, [{ name: "A", value: "1" }, { name: "C", value: "3" }]);
  assert.deepEqual(sent({ url: "https://a.example", header: "A: 1\nB: x:y" }).headers, [{ name: "A", value: "1" }, { name: "B", value: "x:y" }]);
  assert.equal(sent({ url: { raw: "https://a.example/raw" } }).url, "https://a.example/raw");
  assert.equal(sent({ url: { protocol: "https", host: ["api", "a", "example"], port: "8443", path: ["v1", "pets"], query: [{ key: "q", value: "1" }] } }).url, "https://api.a.example:8443/v1/pets?q=1");
});

test("each kind of body has its type", () => {
  const typed = (body: unknown) => {
    const input = sent({ url: "https://a.example", method: "POST", body });
    return [input.headers.find((header) => header.name.toLowerCase() === "content-type")?.value, input.body];
  };
  assert.deepEqual(typed({ mode: "raw", raw: { a: 1 } }), ["application/json", '{"a":1}']);
  assert.deepEqual(typed({ mode: "raw", raw: "[1]", options: { raw: { language: "json" } } }), ["application/json", "[1]"]);
  assert.deepEqual(typed({ mode: "urlencoded", urlencoded: [{ key: "a", value: "1 2" }, { key: "b", value: "3", disabled: true }] }), ["application/x-www-form-urlencoded", "a=1+2"]);
  assert.deepEqual(typed({ mode: "urlencoded", urlencoded: "a=1&b=2" }), ["application/x-www-form-urlencoded", "a=1&b=2"]);
  assert.deepEqual(typed({ mode: "graphql", graphql: { query: "{ pets }", variables: { n: 1 } } }), ["application/json", '{"query":"{ pets }","variables":{"n":1}}']);
  const form = resolveRequest(readScriptRequest({ url: "https://a.example", method: "POST", body: { mode: "formdata", formdata: [{ key: "a", value: "1", type: "text" }] } }), () => undefined);
  assert.deepEqual(form.parts, [{ name: "a", value: "1" }]);
});

test("authorization is Postman's, in both of its forms", () => {
  const header = (auth: unknown) => sent({ url: "https://a.example", auth }).headers;
  assert.deepEqual(header({ type: "bearer", bearer: [{ key: "token", value: "t" }] }), [{ name: "Authorization", value: "Bearer t" }]);
  assert.deepEqual(header({ type: "oauth2", oauth2: [{ key: "accessToken", value: "t" }] }), [{ name: "Authorization", value: "Bearer t" }]);
  assert.deepEqual(header({ type: "basic", basic: { username: "u", password: "p" } }), [{ name: "Authorization", value: "Basic dTpw" }]);
  assert.deepEqual(header({ type: "noauth" }), []);
});

test("what can't be sent says why", () => {
  assert.throws(() => readScriptRequest({}), /needs an address/);
  assert.throws(() => readScriptRequest(undefined), /needs an address/);
  assert.throws(() => readScriptRequest({ url: "https://a.example", method: "TRACE" }), /can't send TRACE/);
  assert.throws(() => readScriptRequest({ url: "https://a.example", body: { mode: "file" } }), /mode "file"/);
  assert.throws(() => readScriptRequest({ url: "https://a.example", body: { mode: "formdata", formdata: [{ key: "f", type: "file", src: "/etc/passwd" }] } }), /can't send files/);
});

function senderWith(send: (input: HttpSendInput) => HttpSendResult | Promise<HttpSendResult>, { on = true, cookies = [] as StudioCookie[] } = {}) {
  const state = { jar: cookies, hidden: [] as string[], inputs: [] as HttpSendInput[] };
  const sender = scriptSender({
    lookup: (name) => (name === "base" ? "https://a.example" : undefined),
    jar: { on, get: () => state.jar, set: (jar) => (state.jar = jar) },
    hide: (values) => state.hidden.push(...values),
    send: async (input) => (state.inputs.push(input), send(input)),
    problemFrom: () => "Couldn't reach the server.",
  });
  return { state, ...sender };
}
const never = new AbortController().signal;
const cookies = applySetCookies([], [["set-cookie", "sid=secret-1; Path=/"]], "https://a.example/").jar;

test("the cookie jar goes to its own site only, and keeps what comes back", async () => {
  const { state, answer } = senderWith(() => answered({ headers: [["set-cookie", "fresh=secret-2; Path=/"]] }), { cookies });
  const got = await answer("{{base}}/x", never);
  assert.deepEqual(state.inputs[0]!.headers, [{ name: "Cookie", value: "sid=secret-1" }]);
  assert.deepEqual(state.jar.map((cookie) => cookie.name).sort(), ["fresh", "sid"]);
  assert.ok("cookieJar" in got && got.cookieJar.length === 2);
  assert.deepEqual(state.hidden, ["secret-1", "secret-2"]);
  await answer("https://elsewhere.example/", never);
  assert.deepEqual(state.inputs[1]!.headers, []);
});

test("with the jar off, nothing is taken from it or put in it", async () => {
  const { state, answer } = senderWith(() => answered({ headers: [["set-cookie", "fresh=1; Path=/"]] }), { on: false, cookies });
  await answer("https://a.example/", never);
  assert.deepEqual(state.inputs[0]!.headers, []);
  assert.equal(state.jar.length, 1);
});

test("a script sends ten, and each is listed", async () => {
  const { state, answer, logs } = senderWith((input) => (input.url.endsWith("/3") ? { ok: false, code: "refused", message: "Nothing is listening there.", timing: { totalMs: 1 } } as HttpSendResult : answered()));
  const answers: ScriptAnswer[] = [];
  for (let i = 1; i <= 11; i += 1) answers.push(await answer({ url: `{{base}}/${i}`, method: "POST" }, never));
  assert.equal(state.inputs.length, 10);
  assert.deepEqual(answers[10], { error: "A script can send at most 10 requests." });
  assert.deepEqual(answers[2], { error: "Nothing is listening there." });
  assert.deepEqual([logs[0]!.level, logs[0]!.text], ["info", "POST https://a.example/1 → 200 OK, 12 ms"]);
  assert.deepEqual([logs[2]!.level, logs[2]!.text], ["warn", "POST https://a.example/3: Nothing is listening there."]);
});

test("a send that throws is an answer too", async () => {
  const { answer } = senderWith(() => Promise.reject(new TypeError("Failed to fetch")));
  assert.deepEqual(await answer("https://a.example", never), { error: "Couldn't reach the server." });
  assert.deepEqual(await answer("{{nobody}}/x", never), { error: "{{nobody}} has no value." });
});

/** A whole script, as the frame runs it, with `send` answering what it sends. */
async function runWith(code: string, send: (request: unknown) => ScriptAnswer | Promise<ScriptAnswer>, variables: Record<string, string> = {}) {
  const { source, userLine } = workerSource(code);
  const context = vm.createContext({ URL });
  context.self = context;
  const result = new Promise<unknown>((resolve) => {
    context.postMessage = (message: { __ccSend?: number; request?: unknown }) => {
      const plain = JSON.parse(JSON.stringify(message)) as typeof message;
      if (!plain.__ccSend) return resolve(plain);
      void Promise.resolve(send(plain.request)).then((answer) => (context.onmessage as (event: unknown) => void)({ data: { __ccAnswer: plain.__ccSend, answer } }));
    };
  });
  vm.runInContext(source, context);
  const input: ScriptInput = { kind: "pre", name: "R", variables, request: { method: "GET", url: "https://a.example", headers: [], body: null } };
  void (context.onmessage as (event: unknown) => void)({ data: input });
  return readResult(await result, userLine);
}
const ok = (body: unknown, status = 200): ScriptAnswer => ({ response: { status, statusText: "OK", timeMs: 5, size: 2, headers: [["X-From", "server"]], body: JSON.stringify(body) }, cookieJar: [] });

test("a callback gets the response, and what it sets is there for the request", async () => {
  const ran = await runWith(
    `pm.environment.set("user", "milo");
pm.sendRequest({ url: "https://a.example/token?for={{user}}", method: "POST" }, (error, response) => {
  pm.test("no error", () => pm.expect(error).to.equal(null));
  pm.test("a response", () => { pm.expect(response).to.have.status(201); pm.expect(response.headers.get("x-from")).to.equal("server"); pm.expect(response.responseTime).to.equal(5); });
  pm.environment.set("token", response.json().token);
  pm.sendRequest("https://a.example/second", (again, second) => pm.environment.set("second", second.text()));
});`,
    (request) => ok((request as { url: string }).url?.includes("for=milo") ? { token: "t-1" } : { url: request }, 201),
  );
  assert.equal(ran.error, undefined);
  assert.deepEqual(ran.tests, [{ name: "no error", passed: true }, { name: "a response", passed: true }]);
  assert.equal(ran.variables.token, "t-1");
  assert.equal(ran.variables.second, '{"url":"https://a.example/second"}');
});

test("without one it's a promise", async () => {
  const ran = await runWith(`const response = await pm.sendRequest("https://a.example");\npm.variables.set("code", response.code);`, () => ok({}));
  assert.equal(ran.variables.code, "200");
});

test("a send that fails reaches the callback and rejects the promise, and the script goes on", async () => {
  const ran = await runWith(
    `pm.sendRequest("https://a.example", (error, response) => console.log("callback:", error.message, response));
try { await pm.sendRequest("https://a.example"); } catch (error) { console.log("promise:", error.message); }`,
    () => ({ error: "Nothing is listening there." }),
  );
  assert.equal(ran.error, undefined);
  assert.deepEqual(ran.logs.map((log) => log.text).sort(), ["callback: Nothing is listening there. ", "promise: Nothing is listening there."]);
});

test("a mistake in a callback stops the script, at its line", async () => {
  const ran = await runWith(`pm.sendRequest("https://a.example", (error, response) => {\n  response.nope();\n});`, () => ok({}));
  assert.match(ran.error ?? "", /nope is not a function/);
});

test("the eleventh isn't sent", async () => {
  let asked = 0;
  const ran = await runWith(`for (let i = 0; i < 11; i++) await pm.sendRequest("https://a.example/" + i);`, () => ((asked += 1), ok({})));
  assert.equal(asked, 10);
  assert.equal(ran.error, "A script can send at most 10 requests.");
});

test("pm.request can be sent as it is", async () => {
  let got: unknown;
  await runWith(`pm.request.headers.add("X-A", "{{a}}");\nawait pm.sendRequest(pm.request);`, (request) => ((got = request), ok({})), { a: "1" });
  assert.deepEqual(sent(got), { method: "GET", url: "https://a.example", headers: [{ name: "X-A", value: "1" }], body: null });
});

test("the console has what was sent where it was sent", () => {
  const logs = logsOf({ tests: [], variables: {}, logs: [{ level: "log", text: "first", at: 10 }, { level: "log", text: "last", at: 30 }] }, "before", [{ level: "info", text: "GET → 200", at: 20 }]);
  assert.deepEqual(logs, [{ level: "log", text: "first", when: "before" }, { level: "info", text: "GET → 200", when: "before" }, { level: "log", text: "last", when: "before" }]);
});
