// The month's AI budget running out, on an API of its own with a stand-in model that says how many tokens it used: the organisation's owners
// and admins are told once at 80% and once when it's gone, and again after the budget is raised; members aren't. In a throwaway organisation.
//   node --env-file=../../.env test/ai-budget.e2e.mjs        (from apps/api, with the dev stack running: it uses the watcher's dist)
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";

import { createDb, schema } from "@codechatter/db";
import { and, eq, inArray, sql } from "drizzle-orm";
import { Redis } from "ioredis";

const PORT = 4023;
const API = `http://127.0.0.1:${PORT}/api`;
const ORIGIN = "http://localhost:8080";
let passed = 0;
let failed = 0;
const check = (name, ok, detail = "") => {
  ok ? (passed += 1) : (failed += 1);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || !detail ? "" : `\n        ${String(detail).slice(0, 500)}`}`);
};

let tokens = 0;
const model = createServer((request, response) => {
  request.resume().on("end", () => {
    response.writeHead(200, { "content-type": "text/event-stream" });
    const say = (delta, finish, usage) => response.write(`data: ${JSON.stringify({ id: "1", object: "chat.completion.chunk", model: "stand-in", choices: [{ index: 0, delta, finish_reason: finish }], ...(usage && { usage }) })}\n\n`);
    say({ content: "Hi." }, null);
    say({}, "stop", { prompt_tokens: tokens - 1, completion_tokens: 1, total_tokens: tokens });
    response.end("data: [DONE]\n\n");
  });
});
await new Promise((resolve) => model.listen(0, "127.0.0.1", resolve));
const child = spawn(process.execPath, ["--enable-source-maps", "--env-file-if-exists=../../.env", "dist/main.js"], {
  env: { ...process.env, API_PORT: String(PORT), LOG_LEVEL: "warn", NODE_ENV: "test", APP_URL: ORIGIN, AI_PROVIDER: "openai", OPENAI_BASE_URL: `http://127.0.0.1:${model.address().port}/v1`, OPENAI_API_KEY: "mock", AI_MODEL: "stand-in", AI_RATE_LIMIT: "1000" },
  stdio: ["ignore", "ignore", "inherit"],
});

const { db, close } = createDb(process.env.DATABASE_URL, { max: 2 });
const redis = new Redis(process.env.VALKEY_URL, { maxRetriesPerRequest: 2 });
const { auditEvents, member, notifications, organization, rooms, user } = schema;
const tag = `ai-budget-${randomBytes(4).toString("hex")}`;
const people = { admin: `${tag}-admin`, member: `${tag}-member` };
let orgId;
try {
  for (let tries = 0; !(await fetch(`${API}/healthz`).then(() => true, () => false)); tries += 1) {
    if (child.exitCode !== null || tries > 120) throw new Error("The API didn't start.");
    await sleep(250);
  }
  const signedIn = await fetch(`${API}/auth/sign-in/email`, { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json" }, body: JSON.stringify({ email: "test1@codechatter.local", password: "codechatter123" }) });
  const cookie = signedIn.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");
  const api = async (method, path, body) => {
    const response = await fetch(`${API}${path}`, { method, headers: { origin: ORIGIN, cookie, ...(body && { "content-type": "application/json" }) }, body: body && JSON.stringify(body) });
    const text = await response.text();
    return { status: response.status, body: text.startsWith("{") || text.startsWith("[") ? JSON.parse(text) : text };
  };
  const owner = (await api("GET", "/me")).body.user.id;
  orgId = (await api("POST", "/auth/organization/create", { name: tag, slug: tag })).body.id;
  const active = await api("POST", "/auth/organization/set-active", { organizationId: orgId });
  if (active.status !== 200) throw new Error(`The new organisation wasn't made active: ${active.status} ${JSON.stringify(active.body)}`);
  await db.insert(user).values(Object.values(people).map((id) => ({ id, name: id, email: `${id}@codechatter.local`, emailVerified: true })));
  await db.insert(member).values(Object.entries(people).map(([role, userId]) => ({ id: userId, organizationId: orgId, userId, role, createdAt: new Date() })));
  const made = await api("POST", "/rooms", { name: "Budget", description: "", templateId: "blank", visibility: "private", joinPolicy: "invite" });
  const room = made.body.id;
  const [placed] = await db.select({ orgId: rooms.orgId }).from(rooms).where(eq(rooms.id, room ?? ""));
  if (placed?.orgId !== orgId) throw new Error(`The room isn't in the new organisation: ${made.status}, in ${placed?.orgId}, not ${orgId}`);
  const budget = async (aiMonthlyTokens) => {
    const set = await api("PUT", `/orgs/${orgId}/policy`, { requireTwoFactor: false, publicRooms: true, guests: true, ai: true, aiEdits: true, internet: true, aiMonthlyTokens, sandboxMonthlyHours: null, chatDays: null, auditDays: null, unusedRoomDays: null });
    if (set.status !== 200) throw new Error(`The budget wasn't set: ${set.status} ${JSON.stringify(set.body)}`);
  };
  /** An answer that uses this many tokens. */
  const ask = async (used) => {
    tokens = used;
    return (await api("POST", `/rooms/${room}/ai/prompt`, { system: "", messages: [{ role: "user", content: "Hi" }], model: "stand-in" })).status;
  };
  const told = async () => (await db.select({ to: notifications.userId, percent: sql`(${notifications.payload}->>'percent')::int` }).from(notifications).where(and(eq(notifications.type, "org.ai-budget"), sql`${notifications.payload}->>'organisation' = ${tag}`)))
    .map(({ to, percent }) => `${to === owner ? "owner" : to.replace(`${tag}-`, "")} ${percent}`).sort().join(", ");
  const becomes = async (wanted) => {
    for (let tries = 0; tries < 20 && (await told()) !== wanted; tries += 1) await sleep(150);
    // And stays so: nothing more on its way.
    await sleep(400);
    return (await told()) === wanted;
  };

  await ask(5_000);
  check("without a budget nobody is told", await becomes(""), await told());
  await budget(10_000);
  await ask(2_000);
  check("nor at 70%", await becomes(""), await told());
  const together = await Promise.all([ask(500), ask(500), ask(500)]);
  check("at 80% the owner and the admin are told, once, however many answers finish together", together.every((status) => status === 200) && (await becomes("admin 80, owner 80")), `${together} ${await told()}`);
  await ask(100);
  check("not again on the way up", await becomes("admin 80, owner 80"), await told());
  await ask(2_000);
  const all = "admin 100, admin 80, owner 100, owner 80";
  check("they're told when it's gone", await becomes(all), await told());
  check("and the AI has stopped", (await ask(10)) === 429);

  const inbox = (await api("GET", "/me/notifications")).body.items.filter((item) => item.payload.organisation === tag);
  check("it's in the inbox, about no room and by nobody", inbox.length === 2 && inbox.every((item) => item.room === null && item.actor === null), JSON.stringify(inbox));
  const events = await db.select({ action: auditEvents.action, data: auditEvents.data }).from(auditEvents).where(and(eq(auditEvents.orgId, orgId), eq(auditEvents.action, "org.ai-budget")));
  check("the audit log has both, with the numbers", events.map(({ data }) => data.percent).sort().join() === "100,80" && events.every(({ data }) => data.budget === 10_000 && data.used >= 8_000), JSON.stringify(events));

  await budget(13_000);
  check("a bigger budget starts the AI again", (await ask(100)) === 200);
  check("and its own warnings", await becomes("admin 100, admin 80, admin 80, owner 100, owner 80, owner 80"), await told());
} catch (error) {
  check("no unexpected error", false, error?.stack ?? String(error));
} finally {
  await db.delete(notifications).where(and(eq(notifications.type, "org.ai-budget"), sql`${notifications.payload}->>'organisation' = ${tag}`));
  if (orgId) {
    await db.delete(organization).where(eq(organization.id, orgId));
    const marks = await redis.keys(`ai-budget:${orgId}:*`);
    if (marks.length) await redis.del(...marks);
  }
  await db.delete(user).where(inArray(user.id, Object.values(people)));
  child.kill();
  model.close();
  redis.disconnect();
  await close();
}
console.log(`\n${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
