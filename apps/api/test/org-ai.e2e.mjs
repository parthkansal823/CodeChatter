// An organisation's own AI account, on an API of its own with two stand-in providers, the server's and the organisation's: which one is asked, with
// which key and model, by people and by code; who may see and change it; that the key is never shown and never goes anywhere it wasn't given for; and
// going back to the server's AI. In throwaway organisations.
//   node --env-file=../../.env test/org-ai.e2e.mjs        (from apps/api, with the dev stack running: it uses the watcher's dist)
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";

import { signServiceToken } from "@codechatter/auth/service-token";
import { createDb, schema } from "@codechatter/db";
import { and, eq, inArray } from "drizzle-orm";

const PORT = 4024;
const API = `http://127.0.0.1:${PORT}/api`;
const ORIGIN = "http://localhost:8080";
const KEY = `org-key-${randomBytes(12).toString("hex")}`;
let passed = 0;
let failed = 0;
const check = (name, ok, detail = "") => {
  ok ? (passed += 1) : (failed += 1);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || !detail ? "" : `\n        ${String(detail).slice(0, 500)}`}`);
};

/** A provider with OpenAI's API that remembers what it was asked, and takes one key. */
async function standIn(key) {
  const asked = [];
  const server = createServer((request, response) => {
    let raw = "";
    request.on("data", (chunk) => (raw += chunk)).on("end", () => {
      const body = JSON.parse(raw || "{}");
      asked.push({ path: request.url, key: request.headers.authorization?.replace("Bearer ", ""), model: body.model });
      if (request.headers.authorization !== `Bearer ${key}`) return void response.writeHead(401, { "content-type": "application/json" }).end(JSON.stringify({ error: { message: `Incorrect API key provided: ${request.headers.authorization}` } }));
      const usage = { prompt_tokens: 7, completion_tokens: 3, total_tokens: 10 };
      if (!body.stream) return void response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ id: "1", object: "chat.completion", model: body.model, choices: [{ index: 0, message: { role: "assistant", content: "ready" }, finish_reason: "stop" }], usage }));
      response.writeHead(200, { "content-type": "text/event-stream" });
      const say = (delta, finish) => response.write(`data: ${JSON.stringify({ id: "1", object: "chat.completion.chunk", model: body.model, choices: [{ index: 0, delta, finish_reason: finish }], ...(finish && { usage }) })}\n\n`);
      say({ content: "ready" }, null);
      say({}, "stop");
      response.end("data: [DONE]\n\n");
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { asked, last: () => asked.at(-1), port: server.address().port, close: () => server.close() };
}
const servers = await standIn("server-key");
const theirs = await standIn(KEY);
const child = spawn(process.execPath, ["--enable-source-maps", "--env-file-if-exists=../../.env", "dist/main.js"], {
  env: {
    ...process.env, API_PORT: String(PORT), LOG_LEVEL: "warn", NODE_ENV: "test", APP_URL: ORIGIN, AI_PROVIDER: "openai", OPENAI_BASE_URL: `http://127.0.0.1:${servers.port}/v1`, OPENAI_API_KEY: "server-key",
    AI_MODEL: "server-model", AI_COMPLETE_MODEL: "", AI_TASK_MODEL: "", AI_RATE_LIMIT: "1000", AI_ORG_PRIVATE_HOSTS: `127.0.0.1:${theirs.port}`,
  },
  stdio: ["ignore", "ignore", "inherit"],
});

const { db, close } = createDb(process.env.DATABASE_URL, { max: 2 });
const { auditEvents, member, orgAi, organization } = schema;
const tag = `org-ai-${randomBytes(4).toString("hex")}`;
const orgs = [];
try {
  for (let tries = 0; !(await fetch(`${API}/healthz`).then(() => true, () => false)); tries += 1) {
    if (child.exitCode !== null || tries > 120) throw new Error("The API didn't start.");
    await sleep(250);
  }
  const signIn = async (email) => {
    const answer = await fetch(`${API}/auth/sign-in/email`, { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json" }, body: JSON.stringify({ email, password: "codechatter123" }) });
    const cookie = answer.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");
    return async (method, path, body) => {
      const response = await fetch(`${API}${path}`, { method, headers: { origin: ORIGIN, cookie, ...(body && { "content-type": "application/json" }) }, body: body && JSON.stringify(body) });
      const text = await response.text();
      return { status: response.status, text, body: text.startsWith("{") || text.startsWith("[") ? JSON.parse(text) : text };
    };
  };
  const [owner, other] = await Promise.all(["test1@codechatter.local", "test2@codechatter.local"].map(signIn));
  const rooms = [];
  for (const name of [`${tag}-own`, `${tag}-server`]) {
    const org = (await owner("POST", "/auth/organization/create", { name, slug: name })).body.id;
    orgs.push(org);
    await owner("POST", "/auth/organization/set-active", { organizationId: org });
    rooms.push((await owner("POST", "/rooms", { name: "AI", description: "", templateId: "blank", visibility: "private", joinPolicy: "invite" })).body.id);
  }
  const [org] = orgs;
  const [room, elsewhere] = rooms;
  const otherId = (await other("GET", "/me")).body.user.id;
  await db.insert(member).values({ id: tag, organizationId: org, userId: otherId, role: "member", createdAt: new Date() });

  const own = { provider: "compatible", baseUrl: `http://127.0.0.1:${theirs.port}/v1`, model: "their-model", completeModel: "their-quick-model", vision: false };
  const put = (input, api = owner) => api("PUT", `/orgs/${org}/ai`, input);
  const ask = async (id, model) => {
    const answer = await owner("POST", `/rooms/${id}/ai/prompt`, { system: "", messages: [{ role: "user", content: "Hi" }], model });
    return { status: answer.status, said: answer.text };
  };
  const status = async (id) => (await owner("GET", `/ai/status${id ? `?room=${id}` : ""}`)).body;

  await ask(room, "server-model");
  check("a room uses the server's AI to begin with", servers.last()?.key === "server-key" && servers.last().model === "server-model" && theirs.asked.length === 0, JSON.stringify(servers.asked));
  const before = (await owner("GET", `/orgs/${org}/ai`)).body;
  check("and the page says so", before.own === null && before.server.configured && before.server.model === "server-model", JSON.stringify(before));

  check("a member can't see, change, try or remove it", (await Promise.all([other("GET", `/orgs/${org}/ai`), put({ ...own, key: KEY }, other), other("POST", `/orgs/${org}/ai/test`, { ...own, key: KEY }), other("DELETE", `/orgs/${org}/ai`)])).every(({ status: code }) => code === 403));
  const refusals = await Promise.all([
    put({ ...own }),
    put({ ...own, key: KEY, baseUrl: "https://10.0.0.5/v1" }),
    put({ ...own, key: KEY, baseUrl: "https://169.254.169.254/v1" }),
    put({ ...own, key: KEY, baseUrl: `http://127.0.0.1:${servers.port}/v1` }),
    put({ ...own, key: KEY, baseUrl: "http://api.example.com/v1" }),
    put({ ...own, key: KEY, provider: "openai" }),
  ]);
  check("it needs a key, and an address that's on the internet, over https, or named by the server's owner", refusals.every(({ status: code }) => code === 400) && (await owner("GET", `/orgs/${org}/ai`)).body.own === null, JSON.stringify(refusals.map(({ status: code, body }) => [code, body.detail])));

  const wrong = (await owner("POST", `/orgs/${org}/ai/test`, { ...own, key: "not-the-right-key" })).body;
  check("a test with a wrong key says so, without the key", wrong.ok === false && /rejected/.test(wrong.message) && !wrong.message.includes("not-the-right-key"), JSON.stringify(wrong));
  const right = (await owner("POST", `/orgs/${org}/ai/test`, { ...own, key: KEY })).body;
  check("and with the right one, that it works, before anything is saved", right.ok === true && theirs.last().model === "their-model" && (await owner("GET", `/orgs/${org}/ai`)).body.own === null, JSON.stringify(right));

  const saved = await put({ ...own, key: KEY });
  check("the owner saves it, and is shown the key's end only", saved.status === 200 && saved.body.own.keyHint === KEY.slice(-4) && !saved.text.includes(KEY), saved.text);
  const [row] = await db.select().from(orgAi).where(eq(orgAi.orgId, org));
  check("the database has the key sealed", row.keySealed.startsWith("cc1:") && !JSON.stringify(row).includes(KEY));

  const asked = servers.asked.length;
  const answer = await ask(room, "their-model");
  check("now its rooms ask the organisation's provider, with its key and model", answer.status === 200 && answer.said.includes("ready") && theirs.last().key === KEY && theirs.last().model === "their-model", JSON.stringify([answer, theirs.last()]));
  check("the server's models aren't offered there", (await ask(room, "server-model")).status === 400 && (await owner("GET", `/rooms/${room}/ai/models`)).body.models.join() === "their-model,their-quick-model");
  const typed = await owner("POST", `/rooms/${room}/ai/complete`, { path: "a.js", language: "javascript", prefix: "const a = ", suffix: "" });
  check("suggestions use the quick one", typed.status === 200 && theirs.last().model === "their-quick-model" && theirs.last().key === KEY, JSON.stringify([typed.status, theirs.last()]));
  const code = await fetch(`${API}/internal/ai-gateway/v1/chat/completions`, { method: "POST", headers: { authorization: `Bearer ${signServiceToken(process.env.SERVICE_SECRET, { aud: "api", sub: room }, 60)}`, "content-type": "application/json" }, body: JSON.stringify({ model: "default", messages: [{ role: "user", content: "Hi" }] }) });
  check("so does code in the room", code.status === 200 && (await code.json()).choices[0].message.content === "ready" && theirs.last().model === "their-model" && theirs.last().key === KEY, `${code.status} ${JSON.stringify(theirs.last())}`);
  check("and none of it reached the server's provider", servers.asked.length === asked, JSON.stringify(servers.asked.slice(asked)));
  const [here, there, everywhere] = [await status(room), await status(elsewhere), await status()];
  check("the room's page is told which AI it has", here.model === "their-model" && here.configured && !here.vision && there.model === "server-model" && everywhere.model === "server-model", JSON.stringify([here, there]));
  check("a room you aren't in tells you nothing", (await other("GET", `/ai/status?room=${elsewhere}`)).status >= 400);
  await ask(elsewhere, "server-model");
  check("another organisation's rooms still use the server's", servers.last().key === "server-key" && servers.asked.length === asked + 1);
  const { month } = (await owner("GET", `/orgs/${org}/usage?days=7`)).body;
  check("what it uses is counted as before", month.aiTokens > 0, JSON.stringify(month));

  const moved = await put({ ...own, baseUrl: "https://api.example.com/v1" });
  check("the saved key doesn't go to another address", moved.status === 400 && /for another/.test(moved.body.detail), moved.text);
  const renamed = await put({ ...own, model: "their-other-model", completeModel: null });
  await ask(room, "their-other-model");
  check("but is kept when only the model changes, from the next question", renamed.status === 200 && theirs.last().model === "their-other-model" && theirs.last().key === KEY, renamed.text);

  await db.update(orgAi).set({ keySealed: "v1.a.b.c", updatedAt: new Date() }).where(eq(orgAi.orgId, org));
  const broken = await ask(room, "their-other-model");
  check("a key the server can't open any more pauses the AI, and says what to do", broken.status === 503 && /enter/i.test(broken.said) && (await owner("GET", `/orgs/${org}/ai`)).body.own.unreadable === true, JSON.stringify(broken));

  await put({ ...own, key: KEY });
  const removed = await owner("DELETE", `/orgs/${org}/ai`);
  await ask(room, "server-model");
  check("without it, its rooms are back on the server's AI", removed.body.own === null && servers.last().model === "server-model" && (await db.select().from(orgAi).where(eq(orgAi.orgId, org))).length === 0, removed.text);

  const events = await db.select({ data: auditEvents.data }).from(auditEvents).where(and(eq(auditEvents.orgId, org), eq(auditEvents.action, "org.ai")));
  check("the audit log has each change, and never the key", events.length === 4 && events.some(({ data }) => data.model === "their-model" && data.newKey) && !JSON.stringify(events).includes(KEY), JSON.stringify(events));
} catch (error) {
  check("no unexpected error", false, error?.stack ?? String(error));
} finally {
  // Its rooms and its AI go with it.
  if (orgs.length) await db.delete(organization).where(inArray(organization.id, orgs));
  child.kill();
  servers.close();
  theirs.close();
  await close();
}
console.log(`\n${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
