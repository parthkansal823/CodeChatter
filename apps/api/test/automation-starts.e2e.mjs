// What starts a room's flows and pipelines by itself, while its sandbox is slow to answer: a change made meanwhile is kept, other rooms aren't held up,
// and a stranger can't wake a room by making up a waiting run's address. On its own API, database and queues, with a stand-in for the runner.
//   node --env-file=../../.env test/automation-starts.e2e.mjs        (from apps/api, with the dev stack running: it uses the watcher's dist)
import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { hashPassword } from "@codechatter/auth";
import { createDb, schema } from "@codechatter/db";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { Redis } from "ioredis";

const [PORT, RUNNER_PORT] = [4061, 4062];
const API = `http://127.0.0.1:${PORT}/api`;
const ORIGIN = "http://localhost:8080";
if (process.env.NODE_ENV === "production") throw new Error("LocalDevelopmentOnly");
const results = [];
const check = (name, ok, detail = "") => {
  results.push(Boolean(ok));
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || !detail ? "" : `  — ${String(typeof detail === "string" ? detail : JSON.stringify(detail)).slice(0, 500)}`}`);
};
async function until(ask, ms = 8_000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) if (await ask()) return true;
  return false;
}

// Not the dev stack's database or queues: its own timer would run these rooms' flows too.
const name = `codechatter_starts_${randomBytes(4).toString("hex")}`;
const main = createDb(process.env.DATABASE_URL, { max: 1 });
const url = new URL(process.env.DATABASE_URL);
url.pathname = `/${name}`;
const valkey = new URL(process.env.VALKEY_URL);
valkey.pathname = "/6";
const redis = new Redis(valkey.href, { lazyConnect: true });
let ours = false;
let handle;
let api;

/** What the runner was asked, and which rooms' sandboxes are slow: a call there waits until it's let go. */
const asked = [];
const held = new Map();
const hold = (room, op) => {
  let release;
  held.set(`${room} ${op}`, new Promise((resolve) => (release = resolve)));
  return () => (held.delete(`${room} ${op}`), release());
};
const ROOM = { slow: "SLOW22", other: "QUICK2" };
const FLOW = { path: "automations/check.flow.json", flowId: "f1" };
const ON = { schedule: null, timezone: "UTC", commit: true, push: false, files: null, chat: null };
const answers = {
  run: () => ({ id: `run-${asked.length}` }),
  poll: () => ({ runs: ["run-of-a-new-item"], items: [] }),
  "test-connection": () => ({ valid: true }),
  waits: () => ({ waits: [] }),
  resume: () => ({ id: "x" }),
  start: () => ({ id: "p1", on: { ...ON, chat: "/check" } }),
};
const runner = createServer((request, response) => {
  let body = "";
  request.on("data", (chunk) => (body += chunk));
  request.on("end", async () => {
    const [, room, what] = /^\/rooms\/([A-Z0-9]{6})\/(automations|pipelines)$/.exec(request.url) ?? [];
    const input = room ? JSON.parse(body) : {};
    if (!answers[input.op]) return response.writeHead(404).end("{}");
    asked.push({ room, what, ...input });
    const answer = answers[input.op]();
    await held.get(`${room} ${input.op}`);
    response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(answer));
  });
});
const calls = (room, op) => asked.filter((call) => call.room === room && call.op === op);

try {
  await main.sql.unsafe(`create database "${name}"`);
  handle = createDb(url.href, { max: 4 });
  await migrate(handle.db, { migrationsFolder: fileURLToPath(new URL("../../../packages/db/drizzle", import.meta.url)) });
  await redis.connect();
  if (await redis.dbsize()) throw new Error("Valkey's database 6 isn't empty: something else is using it.");
  ours = true;
  await new Promise((resolve) => runner.listen(RUNNER_PORT, "127.0.0.1", resolve));
  const { db } = handle;
  const { account, member, organization, roomMembers, rooms, user } = schema;
  const [owner, password] = [randomUUID(), `Data-${randomBytes(18).toString("base64url")}!`];
  await db.insert(user).values({ id: owner, name: "Asha", email: "asha@codechatter.local", emailVerified: true });
  await db.insert(account).values({ id: randomUUID(), userId: owner, accountId: owner, providerId: "credential", password: await hashPassword(password) });
  await db.insert(organization).values({ id: "starts", name: "Starts", slug: "starts", createdAt: new Date() });
  await db.insert(member).values({ id: randomUUID(), organizationId: "starts", userId: owner, role: "owner", createdAt: new Date() });
  await db.insert(rooms).values(Object.values(ROOM).map((id) => ({ id, orgId: "starts", name: id, createdBy: owner })));
  await db.insert(roomMembers).values(Object.values(ROOM).map((roomId) => ({ roomId, userId: owner, role: "owner" })));
  const settingsOf = async (room) => (await db.select({ settings: rooms.settings }).from(rooms).where(eq(rooms.id, room)))[0].settings ?? {};
  /** A trigger's own fields changed behind the API's back, such as when it was turned on. */
  const setTrigger = async (room, id, more) => {
    const settings = await settingsOf(room);
    settings.automationTriggers[id] = { ...settings.automationTriggers[id], ...more };
    await db.update(rooms).set({ settings }).where(eq(rooms.id, room));
  };

  api = spawn(process.execPath, ["--enable-source-maps", "dist/main.js"], {
    env: { ...process.env, DATABASE_URL: url.href, VALKEY_URL: valkey.href, API_PORT: String(PORT), RUNNER_URL: `http://127.0.0.1:${RUNNER_PORT}`, COLLAB_URL: "http://127.0.0.1:9", APP_URL: ORIGIN, LOG_LEVEL: "silent", NODE_ENV: "test", AUTOMATION_SCHEDULE_TICK_MS: "500", SMTP_HOST: "localhost", SMTP_PORT: "1025", SMTP_USER: "", SMTP_PASS: "" },
    stdio: ["ignore", "ignore", "inherit"],
  });
  for (let tries = 0; !(await fetch(`${API}/healthz`).then(() => true, () => false)); tries += 1) {
    if (api.exitCode !== null || tries > 160) throw new Error("The API didn't start.");
    await sleep(250);
  }
  const signedIn = await fetch(`${API}/auth/sign-in/email`, { method: "POST", headers: { "content-type": "application/json", origin: ORIGIN }, body: JSON.stringify({ email: "asha@codechatter.local", password }) });
  const cookie = signedIn.headers.getSetCookie().map((each) => each.split(";")[0]).join("; ");
  const call = async (method, path, body) => {
    const reply = await fetch(`${API}/${path}`, { method, headers: { origin: ORIGIN, cookie, ...(body && { "content-type": "application/json" }) }, ...(body && { body: JSON.stringify(body) }) });
    const text = await reply.text();
    return { status: reply.status, text, body: /^[[{]/.test(text) ? JSON.parse(text) : null };
  };
  const slow = `rooms/${ROOM.slow}`;
  const turnOn = (room, input) => call("POST", `rooms/${room}/automations/triggers`, { ...FLOW, ...input });

  // A flow that looks for new items, changed while its sandbox is still looking.
  const poll = (await turnOn(ROOM.slow, { kind: "poll", poll: { everyMinutes: 60 } })).body;
  check("a flow on new items is turned on", poll?.enabled === true && calls(ROOM.slow, "poll").length === 1, poll);
  const due = () => setTrigger(ROOM.slow, poll.id, { polledAt: Date.now() - 2 * 3600_000 });
  const looking = async () => {
    const before = calls(ROOM.slow, "poll").length;
    const release = hold(ROOM.slow, "poll");
    await due();
    if (!(await until(() => calls(ROOM.slow, "poll").length > before))) throw new Error("It never looked for new items.");
    return async () => (release(), await sleep(700));
  };
  let done = await looking();
  await call("PATCH", `${slow}/automations/triggers/${poll.id}`, { poll: { everyMinutes: 5 } });
  await done();
  check("how often it looks, changed while it's looking, stays changed", (await settingsOf(ROOM.slow)).automationTriggers[poll.id].poll.everyMinutes === 5);
  answers.poll = () => ({ runs: [] });
  done = await looking();
  const [off] = [call("PATCH", `${slow}/automations/triggers/${poll.id}`, { enabled: false }), await sleep(300)];
  await done();
  await off;
  check("turned off while it's looking, it stays off", (await settingsOf(ROOM.slow)).automationTriggers[poll.id].enabled === false);
  answers.poll = () => ({ runs: ["another-run"] });
  await setTrigger(ROOM.slow, poll.id, { enabled: true });
  done = await looking();
  const [removed] = [call("DELETE", `${slow}/automations/triggers/${poll.id}`), await sleep(300)];
  await done();
  await removed;
  await sleep(300);
  const left = await settingsOf(ROOM.slow);
  check("removed while it's looking, nothing of it is left", !left.automationTriggers?.[poll.id] && !left.automationTriggerRuns?.[poll.id], left);

  // A connection being tried.
  const connection = (secret_text) => call("PUT", `${slow}/automations/connections`, { name: "github", piece: "@activepieces/piece-github", value: { type: "SECRET_TEXT", secret_text } });
  await connection("the-first-token");
  const first = (await settingsOf(ROOM.slow)).automationConnections?.github;
  check("a connection is kept", Boolean(first), await settingsOf(ROOM.slow));
  const trying = async (meanwhile) => {
    const before = calls(ROOM.slow, "test-connection").length;
    const release = hold(ROOM.slow, "test-connection");
    const tried = call("POST", `${slow}/automations/connections/github/test`, {});
    await until(() => calls(ROOM.slow, "test-connection").length > before);
    held.delete(`${ROOM.slow} test-connection`);
    await meanwhile();
    release();
    return tried;
  };
  await trying(() => connection("the-second-token"));
  const second = (await settingsOf(ROOM.slow)).automationConnections.github;
  check("its new token isn't swapped back for the one being tried", second.sealed !== first.sealed && !second.lastTest, { same: second.sealed === first.sealed, lastTest: second.lastTest });
  const works = await trying(async () => {});
  check("how a test went is kept with it", works.body?.lastTest?.valid === true && (await settingsOf(ROOM.slow)).automationConnections.github.lastTest.valid === true, works.text);
  const gone = await trying(() => call("DELETE", `${slow}/automations/connections/github`));
  check("removed while it's tried, it stays removed", gone.status === 404 && !(await settingsOf(ROOM.slow)).automationConnections?.github, { status: gone.status, kept: (await settingsOf(ROOM.slow)).automationConnections });

  // A pipeline that's starting.
  const pipeline = "pipelines/check.yaml";
  const event = (room, event, data = {}) => redis.rpush("automations:events", JSON.stringify({ event, room, at: Date.now(), by: [], data }));
  const starting = async () => {
    await call("POST", `${slow}/pipelines/starts`, { enabled: true, path: pipeline, on: ON });
    const before = calls(ROOM.slow, "start").length;
    const release = hold(ROOM.slow, "start");
    await event(ROOM.slow, "git.commit", { branch: "main" });
    if (!(await until(() => calls(ROOM.slow, "start").length > before))) throw new Error("The pipeline never started.");
    return async () => (release(), await sleep(500));
  };
  done = await starting();
  await done();
  check("a pipeline follows its file", (await settingsOf(ROOM.slow)).pipelineStarts[pipeline].on.chat === "/check");
  done = await starting();
  await call("POST", `${slow}/pipelines/starts`, { enabled: false, path: pipeline });
  await done();
  const after = await settingsOf(ROOM.slow);
  check("turned off while it's starting, it stays off", !after.pipelineStarts?.[pipeline] && !after.pipelineStartRuns?.[pipeline], after);

  // One room's sandbox that doesn't answer.
  const everyMinute = { kind: "schedule", schedule: { cron: "* * * * *", timezone: "UTC" } };
  const [stuck, quick] = [(await turnOn(ROOM.slow, everyMinute)).body, (await turnOn(ROOM.other, everyMinute)).body];
  const letGo = hold(ROOM.slow, "run");
  const minutesAgo = () => ({ enabledAt: Date.now() - 5 * 60_000 });
  await setTrigger(ROOM.slow, stuck.id, minutesAgo());
  if (!(await until(() => calls(ROOM.slow, "run").length > 0))) throw new Error("The schedule never ran.");
  await setTrigger(ROOM.other, quick.id, minutesAgo());
  check("another room's schedule runs while one doesn't answer", await until(() => calls(ROOM.other, "run").length > 0, 5_000), asked.slice(-3));
  await turnOn(ROOM.slow, { ...FLOW, flowId: "f2", kind: "event", event: { event: "git.commit" } });
  await turnOn(ROOM.other, { ...FLOW, flowId: "f2", kind: "event", event: { event: "git.commit" } });
  await event(ROOM.slow, "git.commit", { branch: "first" });
  await event(ROOM.slow, "git.commit", { branch: "second" });
  await until(() => calls(ROOM.slow, "run").some((run) => run.trigger === "event"));
  const others = calls(ROOM.other, "run").length;
  await event(ROOM.other, "git.commit", { branch: "main" });
  check("and what happens in it starts its flows", await until(() => calls(ROOM.other, "run").length > others, 5_000), asked.slice(-3));
  letGo();
  await until(() => calls(ROOM.slow, "run").filter((run) => run.trigger === "event").length === 2);
  check("what happened in the slow one is still run, in order", calls(ROOM.slow, "run").filter((run) => run.trigger === "event").map((run) => run.payload.data.branch).join() === "first,second", calls(ROOM.slow, "run"));
  const slots = calls(ROOM.slow, "run").filter((run) => run.trigger === "schedule").map((run) => run.payload.scheduled_at);
  check("and each time on its schedule once", new Set(slots).size === slots.length, slots);

  // Addresses of waiting runs, made up by someone who only knows the room's code.
  const reached = () => calls(ROOM.slow, "resume").length;
  const token = "x".repeat(32);
  for (let n = 0; n < 40; n += 1) await fetch(`${API}/hooks/automations/resume/${ROOM.slow}/20261229-100000-${randomBytes(4).toString("hex")}/${token}`, { method: "POST" });
  check("a stranger can't keep a room awake with addresses they make up", reached() <= 5, `${reached()} of 40 reached the sandbox`);
  const { resumeBase } = calls(ROOM.slow, "run").at(-1);
  const real = resumeBase.replace(ORIGIN, `http://127.0.0.1:${PORT}`);
  const strangers = reached();
  const answered = await fetch(`${real}/20261229-100000-abcd1234/${token}`, { method: "POST" });
  check("the address a run is given still works", answered.status === 200 && reached() === strangers + 1, `${answered.status} ${resumeBase}`);
  const forged = await fetch(`${real.slice(0, -1)}${real.endsWith("A") ? "B" : "A"}/20261229-100000-abcd1234/${token}`, { method: "POST" });
  check("changed by a letter, it finds nothing", forged.status === 404 && reached() === strangers + 1, forged.status);
  answers.waits = () => ({ waits: [{ id: "20261229-100000-0000aaaa", type: "WEBHOOK", resumeAt: null, path: FLOW.path }] });
  const earlier = await fetch(`${API}/hooks/automations/resume/${ROOM.slow}/20261229-100000-0000aaaa/${token}`, { method: "POST" });
  check("one given out before addresses had the room's mark still works for a run that's waiting", earlier.status === 200, earlier.status);
} catch (error) {
  check("nothing unexpected happened", false, error.stack ?? String(error));
} finally {
  if (api && api.exitCode === null) await new Promise((resolve) => (api.once("exit", resolve), api.kill()));
  runner.closeAllConnections();
  runner.close();
  if (ours) await redis.flushdb();
  redis.disconnect();
  await handle?.close();
  await main.sql.unsafe(`drop database if exists "${name}" with (force)`).catch((error) => check("its database is removed", false, error.message));
  await main.close();
}
const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} passed`);
process.exitCode = passed === results.length ? 0 : 1;
