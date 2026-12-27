// An organisation's sandbox hours for the month running out, on the dev stack, in a throwaway organisation and room: the owner and admin are
// told once at 80% and once when they're gone; a sandbox that's up carries on and can be restarted; one that has stopped can't start again, and
// a Run, the preview, a database and Restart all say why; an interview's always can; and a higher limit lets it start.
//   node --env-file=../../.env test/sandbox-hours.e2e.mjs        (from apps/api, with the dev stack running; the runner on Docker)
import { execFile } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";

import { signServiceToken } from "@codechatter/auth/service-token";
import { createDb, schema } from "@codechatter/db";
import { and, eq, inArray, sql } from "drizzle-orm";
import { Redis } from "ioredis";

const run = promisify(execFile);
const API = `${process.env.API_INTERNAL_URL ?? "http://127.0.0.1:4000"}/api`;
const RUNNER = process.env.RUNNER_URL ?? "http://127.0.0.1:4200";
const SECRET = process.env.SERVICE_SECRET;
const ORIGIN = process.env.APP_URL ?? "http://localhost:8080";
let passed = 0;
let failed = 0;
const check = (name, ok, detail = "") => {
  ok ? (passed += 1) : (failed += 1);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || !detail ? "" : `\n        ${String(detail).slice(0, 500)}`}`);
};

const { db, close } = createDb(process.env.DATABASE_URL, { max: 2 });
const redis = new Redis(process.env.VALKEY_URL, { maxRetriesPerRequest: 2 });
const { auditEvents, member, notifications, organization, rooms, user } = schema;
const tag = `sandbox-hours-${randomBytes(4).toString("hex")}`;
const people = { admin: `${tag}-admin`, member: `${tag}-member` };
const SPENT = /sandbox hours for the month are used up/;
let api;
let orgId;
const made = [];
try {
  const signedIn = await fetch(`${API}/auth/sign-in/email`, { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json" }, body: JSON.stringify({ email: "test1@codechatter.local", password: "codechatter123" }) });
  const cookie = signedIn.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");
  api = async (method, path, body) => {
    const response = await fetch(`${API}${path}`, { method, headers: { origin: ORIGIN, cookie, ...(body && { "content-type": "application/json" }) }, body: body && JSON.stringify(body) });
    const text = await response.text();
    return { status: response.status, body: text.startsWith("{") || text.startsWith("[") ? JSON.parse(text) : text };
  };
  const owner = (await api("GET", "/me")).body.user.id;
  orgId = (await api("POST", "/auth/organization/create", { name: tag, slug: tag })).body.id;
  await api("POST", "/auth/organization/set-active", { organizationId: orgId });
  await db.insert(user).values(Object.values(people).map((id) => ({ id, name: id, email: `${id}@codechatter.local`, emailVerified: true })));
  await db.insert(member).values(Object.entries(people).map(([role, userId]) => ({ id: userId, organizationId: orgId, userId, role, createdAt: new Date() })));
  for (const name of ["Hours", "Interview"]) made.push((await api("POST", "/rooms", { name, description: "", templateId: "python", visibility: "private", joinPolicy: "invite" })).body.id);
  const [room, interview] = made;
  // Scheduling a real one isn't what's tested here: only that its kind of room is let through.
  await db.update(rooms).set({ kind: "interview" }).where(eq(rooms.id, interview));

  const limit = (sandboxMonthlyHours) => api("PUT", `/orgs/${orgId}/policy`, { requireTwoFactor: false, publicRooms: true, guests: true, ai: true, aiEdits: true, internet: true, aiMonthlyTokens: null, sandboxMonthlyHours, chatDays: null, auditDays: null, unusedRoomDays: null });
  const internal = (path, sub = "runner", body) =>
    fetch(`${API}/internal/usage/${path}`, { method: body ? "POST" : "GET", headers: { authorization: `Bearer ${signServiceToken(SECRET, { aud: "api", sub }, 60)}`, "content-type": "application/json" }, body: body && JSON.stringify(body) });
  /** What the runner sends: the sandbox was up this many hours. */
  const up = async (hours) => (await internal("sandboxes", "runner", { id: randomUUID(), day: new Date().toISOString().slice(0, 10), rooms: [{ room, ms: hours * 3_600_000 }] })).status;
  const refusal = async (id, sub) => {
    const answer = await internal(`sandboxes/${id}`, sub);
    return answer.ok ? (await answer.json()).refusal : answer.status;
  };
  const told = async () => (await db.select({ to: notifications.userId, percent: sql`(${notifications.payload}->>'percent')::int` }).from(notifications).where(and(eq(notifications.type, "org.sandbox-hours"), sql`${notifications.payload}->>'organisation' = ${tag}`)))
    .map(({ to, percent }) => `${to === owner ? "owner" : to.replace(`${tag}-`, "")} ${percent}`).sort().join(", ");

  // The runner, as the API calls it.
  const runner = (method, path, body) =>
    fetch(`${RUNNER}/rooms/${room}${path}`, { method, headers: { authorization: `Bearer ${signServiceToken(SECRET, { aud: "runner", sub: room, uid: "e2e-user", name: "E2E" })}`, "content-type": "application/json" }, body: body && JSON.stringify(body) });
  const file = "main.py";
  const runFile = async () => {
    const events = (await (await runner("POST", "/runs", { path: file, stateVector: "AA==" })).text()).split("\n").filter(Boolean).map((line) => JSON.parse(line));
    return { exit: events.find((event) => event.type === "exit")?.exit.code ?? null, error: events.find((event) => event.type === "error")?.message ?? null };
  };
  const container = `cc-${process.env.SANDBOX_NAMESPACE ?? "dev"}-room-${room.toLowerCase()}`;
  const stopped = async () => {
    // As when it's idle: the container stops, and the runner sees its agent go.
    await run("docker", ["stop", "-t", "1", container]);
    for (let tries = 0; tries < 40 && (await (await runner("GET", "/sandbox")).json()).running; tries += 1) await sleep(250);
  };

  await up(5);
  check("without a limit nobody is told, and sandboxes start", (await told()) === "" && (await refusal(room)) === null, await told());
  const free = await runFile();
  check("a Run starts the room's sandbox", free.error === null && free.exit === 0, JSON.stringify(free));

  await limit(10);
  await up(2);
  check("nor at 70%", (await told()) === "", await told());
  const together = await Promise.all([up(0.5), up(0.5)]);
  check("at 80% the owner and the admin are told, once, however many reports come together", together.join() === "204,204" && (await told()) === "admin 80, owner 80", `${together} ${await told()}`);
  check("and sandboxes still start", (await refusal(room)) === null);
  await up(2);
  check("they're told when the hours are gone", (await told()) === "admin 100, admin 80, owner 100, owner 80", await told());
  check("then a room's sandbox is refused, but not an interview's, nor a room's we don't know", SPENT.test(await refusal(room)) && (await refusal(interview)) === null && (await refusal("ZZZZZ9")) === null, await refusal(room));
  check("only the runner may ask", (await refusal(room, room)) === 401 && (await fetch(`${API}/internal/usage/sandboxes/${room}`)).status === 401);

  const on = await runFile();
  check("a sandbox that's up carries on", on.error === null && on.exit === 0, JSON.stringify(on));
  const restarted = await api("POST", `/rooms/${room}/sandbox/restart`);
  const after = await runFile();
  check("and can be restarted", restarted.status < 300 && after.error === null && after.exit === 0, `${restarted.status} ${JSON.stringify(after)}`);

  await stopped();
  const refused = await runFile();
  check("once it has stopped, a Run says why it can't start", refused.exit === null && SPENT.test(refused.error), JSON.stringify(refused));
  const [restart, dev, database] = [await api("POST", `/rooms/${room}/sandbox/restart`), await api("POST", `/rooms/${room}/dev`), await api("POST", `/rooms/${room}/databases/redis`)];
  check("so do Restart, the dev server and starting a database", [restart, dev, database].every(({ status, body }) => status === 409 && SPENT.test(body.detail)), JSON.stringify([restart, dev, database]));
  const preview = await runner("GET", "/preview/3000/");
  check("and the preview, on a page of its own", preview.status === 503 && SPENT.test(await preview.text()), preview.status);
  const { stdout } = await run("docker", ["ps", "-a", "--filter", `label=codechatter.room=${room}`, "--format", "{{.Names}} {{.State}}"]);
  check("nothing of the room's runs", !/running/.test(stdout), stdout);

  const inbox = (await api("GET", "/me/notifications")).body.items.filter((item) => item.payload.organisation === tag);
  check("it's in the inbox, about no room and by nobody", inbox.length === 2 && inbox.every((item) => item.type === "org.sandbox-hours" && item.room === null && item.actor === null), JSON.stringify(inbox));
  const events = await db.select({ data: auditEvents.data }).from(auditEvents).where(and(eq(auditEvents.orgId, orgId), eq(auditEvents.action, "org.sandbox-hours")));
  check("the audit log has both, with the numbers", events.map(({ data }) => data.percent).sort().join() === "100,80" && events.every(({ data }) => data.budget === 10 && data.used >= 8), JSON.stringify(events));
  const { month } = (await api("GET", `/orgs/${orgId}/usage?days=7`)).body;
  check("the Usage page has the month beside its limit", month.sandboxHours === 10 && month.sandboxSeconds === 10 * 3600, JSON.stringify(month));

  await limit(20);
  const again = await runFile();
  check("a higher limit lets it start", again.error === null && again.exit === 0, JSON.stringify(again));
  check("a limit of no hours isn't one", (await limit(0)).status === 400);
} catch (error) {
  check("no unexpected error", false, error?.stack ?? String(error));
} finally {
  // The rooms first, so their sandboxes go with them.
  for (const id of made) await api("DELETE", `/rooms/${id}`).catch(() => {});
  await db.delete(notifications).where(and(eq(notifications.type, "org.sandbox-hours"), sql`${notifications.payload}->>'organisation' = ${tag}`));
  if (orgId) {
    await db.delete(organization).where(eq(organization.id, orgId));
    const marks = await redis.keys(`sandbox-hours:${orgId}:*`);
    if (marks.length) await redis.del(...marks);
  }
  await db.delete(user).where(inArray(user.id, Object.values(people)));
  redis.disconnect();
  await close();
}
console.log(`\n${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
