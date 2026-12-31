// Nobody takes the API from everybody else by sending it a lot. A few routes take bodies of up to 30 MB, which used to be held in memory and worked through
// before anything asked who was sending them: ten at once, from anyone at all, ended the server. And what a person sent over the socket wasn't counted, so a
// visitor to a public room could fill its chat as fast as their connection went. It checks too that whoever has a token rather than a sign-in still gets in.
// An API of its own on :4063, and a disposable public room, deleted at the end.
//   node --env-file=../../.env test/floods.e2e.mjs        (from apps/api, with the dev stack running: it uses the watcher's dist)
import { signServiceToken } from "@codechatter/auth/service-token";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { request } from "node:http";
import { createRequire } from "node:module";
import { setTimeout as sleep } from "node:timers/promises";

const { io } = createRequire(new URL("../../web/package.json", import.meta.url))("socket.io-client");
const PORT = 4063;
const API = `http://127.0.0.1:${PORT}`;
const ORIGIN = process.env.APP_URL ?? "http://localhost:8080";
const LIMIT = 40;
const MB = 1024 * 1024;
const results = [];
const record = (name, ok, detail = "") => {
  results.push(Boolean(ok));
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || !detail ? "" : `  — ${String(detail).replace(/\s+/g, " ").slice(0, 300)}`}`);
};

const LARGE = ["rooms/E2ETST/repo/commit", "rooms/E2ETST/repo/publish", `interviews/${randomUUID()}/ai-review`, "rooms/E2ETST/evals", "rooms/E2ETST/data/summary"];
/** Sends `body`, said to be `length` long, and waits for an answer: null if there's none. */
const post = (path, body, { length = body.length, headers = {}, wait = 4000 } = {}) =>
  new Promise((resolve) => {
    const req = request(`${API}/api/${path}`, { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json", "content-length": length, ...headers } }, (res) => {
      let text = "";
      res.on("data", (chunk) => (text += chunk));
      res.on("end", () => done({ status: res.statusCode, text }));
      res.on("error", () => {});
    });
    const timer = setTimeout(() => done(null), wait);
    function done(answer) {
      clearTimeout(timer);
      if (!answer) req.destroy();
      resolve(answer);
    }
    req.on("error", () => done(null));
    if (body.length === length) req.end(body);
    else req.write(body);
  });
const said = (answer) => (answer ? `${answer.status} ${answer.text}` : "no answer");
/** The longest anybody else waited for an answer while `work` went on. */
async function longestWait(work) {
  let longest = 0;
  let going = true;
  const asking = (async () => {
    while (going) {
      const started = Date.now();
      await fetch(`${API}/api/healthz`).then((answer) => answer.arrayBuffer(), () => {});
      longest = Math.max(longest, Date.now() - started);
      await sleep(10);
    }
  })();
  await work();
  going = false;
  await asking;
  return longest;
}
/** Asks the dev API as a person, for making and removing what this needs. */
async function person(email) {
  const answer = await fetch(`${ORIGIN}/api/auth/sign-in/email`, { method: "POST", headers: { "content-type": "application/json", origin: ORIGIN }, body: JSON.stringify({ email, password: "codechatter123" }) });
  if (!answer.ok) throw new Error(`sign-in: ${answer.status}`);
  const cookie = answer.headers.getSetCookie().map((one) => one.split(";")[0]).join("; ");
  const ask = async (method, path, body) => {
    const response = await fetch(`${ORIGIN}/api/${path}`, { method, headers: { origin: ORIGIN, cookie, ...(body && { "content-type": "application/json" }) }, ...(body && { body: JSON.stringify(body) }) });
    const text = await response.text();
    return { status: response.status, body: /^[[{]/.test(text) ? JSON.parse(text) : null };
  };
  return { cookie, ask };
}
const open = (cookie) =>
  new Promise((resolve, reject) => {
    const socket = io(API, { transports: ["websocket"], reconnection: false, forceNew: true, extraHeaders: { cookie, origin: ORIGIN } });
    socket.on("connect", () => resolve(socket));
    socket.on("connect_error", reject);
  });

const child = spawn(process.execPath, ["--env-file-if-exists=../../.env", "dist/main.js"], {
  env: { ...process.env, API_PORT: String(PORT), LOG_LEVEL: "error", NODE_ENV: "test", APP_URL: ORIGIN, API_RATE_LIMIT: String(LIMIT), AI_GATEWAY_RATE_LIMIT: "0" },
  stdio: ["ignore", "ignore", "inherit"],
});
let owner = null;
let room = null;
let agent = null;
const sockets = [];
try {
  for (let tries = 0; ; tries += 1) {
    if (child.exitCode !== null) throw new Error(`The API stopped (${child.exitCode}).`);
    if (await fetch(`${API}/api/healthz`).then(() => true, () => false)) break;
    if (tries > 120) throw new Error("The API didn't start.");
    await sleep(500);
  }
  owner = await person("test1@codechatter.local");
  const visitor = await person("test2@codechatter.local");
  room = (await owner.ask("POST", "rooms", { name: "Floods", description: "", templateId: "blank", visibility: "public" })).body.id;

  // A stranger. Only the start of each is sent, so an answer means nobody waited for the rest.
  for (const path of LARGE) {
    const answer = await post(path, Buffer.alloc(64 * 1024, "["), { length: 7 * MB });
    record(`a stranger's large request to ${path.split("/").slice(-2).join("/")} is refused before it's read`, answer?.status === 401, answer ? said(answer) : "no answer: the API was waiting for the rest");
  }
  // The dearest there is to work through for its size.
  const costly = Buffer.from(`[${"[],".repeat(14 * 349_525 - 1)}[]]`);
  const waited = await longestWait(() => post(LARGE[0], costly, { wait: 20_000 }));
  record("and nobody else waits for it", waited < 400, `${waited} ms`);
  record("a small one is refused as ever", (await post(LARGE[0], Buffer.from("{}")))?.status === 401);

  // Someone signed in.
  const mine = Buffer.from(JSON.stringify({ message: "", files: [], extra: "x".repeat(5 * MB) }));
  const cookie = { cookie: visitor.cookie };
  const read = await post(LARGE[0], mine, { headers: cookie });
  record("someone signed in has theirs read", read?.status === 400, said(read));
  const waiting = [1, 2, 3].map(() => post(LARGE[0], Buffer.alloc(1024, "["), { length: 7 * MB, headers: cookie, wait: 2500 }));
  await sleep(800);
  const fourth = await post(LARGE[0], Buffer.alloc(1024, "["), { length: 7 * MB, headers: cookie });
  record("a fourth at once is asked to wait", fourth?.status === 429 && /large requests/.test(fourth.text), said(fourth));
  await Promise.all(waiting);
  await sleep(300);
  const again = await post(LARGE[0], mine, { headers: cookie });
  record("and may go on once those are over", again?.status === 400, said(again));

  // Whoever comes with a token instead: a room's own code, the runner, a person's tools, a company's directory, GitHub.
  const service = (sub) => ({ authorization: `Bearer ${signServiceToken(process.env.SERVICE_SECRET, { aud: "api", sub })}` });
  const prompt = Buffer.from(JSON.stringify({ model: "any", messages: [{ role: "user", content: "x".repeat(5.5 * MB) }] }));
  const gateway = await post("internal/ai-gateway/v1/chat/completions", prompt, { headers: service(room) });
  record("a room's code can send the AI 5.5 MB", gateway?.status === 403 && /doesn't let code in rooms/.test(gateway.text), said(gateway));
  const forged = await post("internal/ai-gateway/v1/chat/completions", prompt, { headers: { authorization: "Bearer made-up" } });
  record("without the room's token it's too large", forged?.status === 413, said(forged));
  const report = await post("internal/usage/sandboxes", Buffer.from("{}"), { headers: service("runner") });
  record("the runner's reports get in", report?.status === 400 && /report of sandbox hours/.test(report.text), said(report));
  const made = await owner.ask("POST", "me/agents", { days: 7, name: "Floods", access: "edit", rooms: [room] });
  if (!made.body?.agent) throw new Error(`a token: ${made.status} ${JSON.stringify(made.body)}`);
  agent = made.body.agent.id;
  const token = { authorization: `Bearer ${made.body.token}` };
  const posted = await post(`v1/rooms/${room}/messages`, Buffer.from(JSON.stringify({ text: "From a script." })), { headers: token });
  record("a person's token works on the REST API", posted?.status === 204, said(posted));
  const tools = await post("mcp", Buffer.from(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" })), { headers: { ...token, accept: "application/json, text/event-stream" } });
  record("and over MCP", tools?.status === 200 && tools.text.includes('"tools"'), said(tools));
  const directory = await post("scim/v2/Users", Buffer.from(JSON.stringify({ schemas: [], userName: "x".repeat(1.5 * MB) })), { headers: { authorization: "Bearer made-up" } });
  record("a company's directory is answered in its own form", directory?.status === 401 && directory.text.includes("scim:api:messages"), said(directory));
  const delivery = await post(`github/webhooks/${room}`, Buffer.alloc(4 * MB, "["), { headers: { "x-hub-signature-256": "sha256=no" } });
  record("a delivery for a room without a webhook is too large", delivery?.status === 413, said(delivery));
  const small = await post(`github/webhooks/${room}`, Buffer.from("{}"), {});
  record("a small one is told there's none", small?.status === 404, said(small));

  // Over the socket. The minute's count starts again for the visitor, who has used some of it above.
  const others = await person("test1@codechatter.local");
  const tabs = await Promise.all(Array.from({ length: 6 }, () => open(others.cookie)));
  sockets.push(...tabs);
  // Six tabs, each back twenty times after losing its connection.
  const joined = [];
  for (let i = 0; i < 20; i += 1) joined.push(...(await Promise.all(tabs.map((tab) => tab.emitWithAck("room:join", room)))));
  record("coming back many times, with many tabs, uses nothing up", joined.length === 120 && joined.every((one) => one.ok), JSON.stringify(joined.find((one) => !one.ok)));
  const first = await tabs[0].emitWithAck("chat:send", { roomId: room, body: "Hello", clientId: randomUUID() });
  record("and they can still say something", first.ok, JSON.stringify(first));

  const flood = await open(visitor.cookie);
  sockets.push(flood);
  await flood.emitWithAck("room:join", room);
  const sent = await Promise.all(Array.from({ length: LIMIT * 4 }, (_, i) => flood.emitWithAck("chat:send", { roomId: room, body: `Flood ${i}`, clientId: randomUUID() })));
  const through = sent.filter((one) => one.ok).length;
  record("a visitor's flood of messages stops at the limit", through <= LIMIT, `${through} of ${sent.length} were posted`);
  record("and says why", /Too many requests\. Try again in/.test(sent.at(-1).error ?? ""), JSON.stringify(sent.at(-1)));
  const rested = await fetch(`${API}/api/rooms`, { headers: { cookie: visitor.cookie } });
  record("it's one count, however they ask", rested.status === 429, rested.status);

  const gone = new Promise((resolve) => flood.on("disconnect", resolve));
  for (let i = 0; i < 6000; i += 1) flood.emit("room:leave", "nowhere");
  record("a connection that sends without stopping is ended", (await Promise.race([gone, sleep(8000)])) !== undefined);
  record("the others' go on", tabs.every((tab) => tab.connected));
} catch (error) {
  record("the test ran to its end", false, error.stack);
} finally {
  for (const socket of sockets) socket.close();
  if (agent) await owner.ask("DELETE", `me/agents/${agent}`).catch(() => {});
  if (room) record("the room is gone", [200, 204].includes((await owner.ask("DELETE", `rooms/${room}`)).status));
  child.kill();
}
console.log(`\n${results.filter(Boolean).length}/${results.length} passed`);
process.exit(results.every(Boolean) ? 0 : 1);
