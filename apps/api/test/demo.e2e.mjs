// "Try the demo", on its own API: a guest signed in with their tour room, what guests can't do, how many a network may make, and the cleanup:
// which guests it deletes after a day, with their rooms, and who it leaves alone.
//   node --env-file=../../.env test/demo.e2e.mjs        (from apps/api, with the dev stack running: it uses the watcher's dist)
import { spawn } from "node:child_process";
import { randomBytes, randomInt } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

import { createDb, schema } from "@codechatter/db";
import { eq, inArray } from "drizzle-orm";
import { Redis } from "ioredis";

const PORT = 4022;
const API = `http://127.0.0.1:${PORT}/api`;
const ORIGIN = "http://localhost:8080";
const HOUR = 3600_000;
let passed = 0;
let failed = 0;
const check = (name, ok, detail = "") => {
  ok ? (passed += 1) : (failed += 1);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || !detail ? "" : `\n        ${String(detail).slice(0, 500)}`}`);
};
async function startApi(env = {}) {
  const child = spawn(process.execPath, ["--enable-source-maps", "--env-file-if-exists=../../.env", "dist/main.js"], {
    env: { ...process.env, API_PORT: String(PORT), LOG_LEVEL: "silent", NODE_ENV: "test", APP_URL: ORIGIN, DEMO_ENABLED: "true", ...env },
    stdio: ["ignore", "ignore", "inherit"],
  });
  for (let tries = 0; !(await fetch(`${API}/healthz`).then(() => true, () => false)); tries += 1) {
    if (child.exitCode !== null || tries > 120) throw new Error("The API didn't start.");
    await sleep(250);
  }
  return () => new Promise((resolve) => (child.once("exit", resolve), child.kill()));
}
/** Addresses kept for documentation, so that the count of guests is this run's own. */
const network = () => `2001:db8:${randomInt(1, 0xffff).toString(16)}::${randomInt(1, 9999)}`;
/** Another address of the same network: whoever has one IPv6 address has the 2^64 beside it too. */
const beside = (address) => address.replace(/::.*/, `::${randomInt(10_000, 0xffff).toString(16)}:${randomInt(1, 0xffff).toString(16)}`);
async function start(from) {
  const response = await fetch(`${API}/demo/start`, { method: "POST", headers: { origin: ORIGIN, "x-forwarded-for": from } });
  return { status: response.status, cookie: response.headers.getSetCookie().map((cookie) => cookie.split(";")[0]).join("; "), body: await response.json() };
}
const api = async (cookie, method, path, body) => {
  const response = await fetch(`${API}${path}`, { method, headers: { origin: ORIGIN, cookie, ...(body && { "content-type": "application/json" }) }, body: body && JSON.stringify(body) });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
};

const { db, close } = createDb(process.env.DATABASE_URL, { max: 2 });
const redis = new Redis(process.env.VALKEY_URL ?? process.env.REDIS_URL ?? "redis://127.0.0.1:6379", { lazyConnect: true });
const { user, rooms, interviews, organization } = schema;
const tag = `demo-e2e-${randomBytes(4).toString("hex")}`;
const from = network();
const made = [];
let stop = await startApi();
try {
  // A guest.
  const guest = await start(from);
  check("one click gives a guest, signed in, with a room", guest.status === 200 && /^[A-Z0-9]{6}$/.test(guest.body.roomId) && guest.cookie.length > 0 && guest.body.name.startsWith("Guest "), JSON.stringify(guest));
  const me = (await api(guest.cookie, "GET", "/me")).body.user;
  made.push(me.id);
  const room = (await api(guest.cookie, "GET", `/rooms/${guest.body.roomId}`)).body;
  check("the room is theirs, private, with the tour", room.visibility === "private" && room.role === "owner" && room.templateId === "tour", JSON.stringify(room));
  check("their password isn't in the answer", !/password/i.test(JSON.stringify(guest.body)) && Object.keys(guest.body).sort().join() === "name,roomId");
  const other = await start(from);
  made.push((await api(other.cookie, "GET", "/me")).body.user.id);
  check("another guest can't open it", (await api(other.cookie, "GET", `/rooms/${guest.body.roomId}`)).status === 404);
  check("a guest's pages can't be published to the web", room.policy.publicPages === "demo", JSON.stringify(room.policy));
  check("a guest's room can't be made larger", (await api(guest.cookie, "PUT", `/rooms/${guest.body.roomId}/sandbox/size`, { size: "large" })).status === 403);
  check("a guest can't connect an agent", (await api(guest.cookie, "POST", "/me/agents", { name: "Nod" })).status === 403);

  // How many from one network.
  const more = await Promise.all(Array.from({ length: 5 }, () => start(beside(from))));
  for (const { status, cookie } of more) if (status === 200) made.push((await api(cookie, "GET", "/me")).body.user.id);
  check("five an hour from one network, even all at once and each from an address of its own", more.filter(({ status }) => status === 200).length === 3 && more.filter(({ status }) => status === 429).length === 2, more.map(({ status }) => status).join());

  // The cleanup, which runs as an API starts.
  const [today, old, sitting, done] = made;
  const longAgo = new Date(Date.now() - 25 * HOUR);
  const person = { id: tag, name: "Not a guest", email: `${tag}@codechatter.local`, emailVerified: true, createdAt: longAgo };
  // Their address only looks like a guest's.
  const lookalike = { ...person, id: `${tag}-2`, email: `${tag}@guest.codechatter.local.example` };
  await db.insert(user).values([person, lookalike]);
  made.push(person.id, lookalike.id);
  const roomOf = async (id) => (await db.select({ id: rooms.id, orgId: rooms.orgId }).from(rooms).innerJoin(organization, eq(rooms.orgId, organization.id)).where(eq(organization.slug, `u-${id}`)))[0];
  const [oldRoom, sittingRoom, doneRoom] = await Promise.all([old, sitting, done].map(roomOf));
  const interview = (candidateUserId, { id: roomId, orgId }, status) => ({
    orgId, roomId, candidateUserId, status, candidateName: "Guest", durationMinutes: 30, candidateTokenHash: randomBytes(32).toString("hex"),
    question: { title: "Q", prompt: "", file: "a.py", starterFiles: [], tests: [], rubric: [], timeLimitMs: 1000 },
  });
  // Held in a room that stays, as an interviewer's would.
  const [, finished] = await db.insert(interviews).values([interview(sitting, sittingRoom, "live"), interview(done, await roomOf(today), "finished")]).returning({ id: interviews.id });
  await db.update(user).set({ createdAt: longAgo }).where(inArray(user.id, [old, sitting, done]));
  await stop();
  stop = await startApi({ DEMO_ENABLED: "false" });
  const there = async () => (await db.select({ id: user.id }).from(user).where(inArray(user.id, made))).map(({ id }) => id);
  for (let tries = 0; tries < 40 && (await there()).includes(old); tries += 1) await sleep(250);
  const left = await there();
  check("a guest from yesterday is deleted, where the demo is off too", !left.includes(old));
  check("with their room and workspace", (await db.select().from(rooms).where(inArray(rooms.id, [oldRoom.id, doneRoom.id]))).length === 0 && !(await roomOf(old)));
  check("one in an interview stays until it's over", left.includes(sitting) && !left.includes(done));
  check("a finished interview is kept, without the guest", (await db.select({ who: interviews.candidateUserId }).from(interviews).where(eq(interviews.id, finished.id)))[0]?.who === null);
  check("today's guest stays", left.includes(today) && (await api(guest.cookie, "GET", `/rooms/${guest.body.roomId}`)).status === 200);
  check("people who aren't guests stay, however old", left.includes(person.id) && left.includes(lookalike.id));
  check("with the demo off, nobody gets in that way", (await start(network())).status === 404);
} catch (error) {
  check("no unexpected error", false, error?.stack ?? String(error));
} finally {
  await stop();
  // Only what this run made: each guest's own workspace, then the guest.
  if (made.length) {
    await db.delete(organization).where(inArray(organization.slug, made.map((id) => `u-${id}`)));
    await db.delete(user).where(inArray(user.id, made));
  }
  await redis.del(`demo:ip:${from.replace(/::.*/, ":0")}`).catch(() => {});
  redis.disconnect();
  await close();
}
console.log(`\n${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
