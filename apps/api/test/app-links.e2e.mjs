// The link that gets an Android app onto a phone: whoever has it can download the app without signing in, for fifteen minutes, and only while the person who
// made it may still run code in a room that may have public links. An API of its own on :4050, a stand-in runner that has one app, and a throwaway organisation.
//   node --env-file=../../.env test/app-links.e2e.mjs        (from apps/api, with the dev stack running: it uses the watcher's dist)
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { createDb, schema } from "@codechatter/db";
import { and, eq, inArray } from "drizzle-orm";
import { Redis } from "ioredis";

const ORIGIN = process.env.APP_URL ?? "http://localhost:8080";
const PORT = 4050;
const API = `http://127.0.0.1:${PORT}/api`;
let passed = 0;
let failed = 0;
const check = (name, ok, detail = "") => {
  ok ? (passed += 1) : (failed += 1);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  — ${JSON.stringify(detail)?.slice(0, 500)}`}`);
};

const { db, close } = createDb(process.env.DATABASE_URL, { max: 2 });
const redis = new Redis(process.env.VALKEY_URL);
const { auditEvents, organization, orgPolicies, roomMembers, rooms, user } = schema;
const tag = `app-links-${randomBytes(4).toString("hex")}`;
const APP = "app/build/outputs/apk/debug/app-debug.apk";
const BYTES = Buffer.concat([Buffer.from("PK"), randomBytes(300_000)]);

/** The runner: it has one app, until it's told that it's gone or that it isn't well. */
let state = "there";
const asked = [];
const runner = createServer((req, res) => {
  const url = new URL(req.url, "http://runner");
  req.resume();
  if (!url.pathname.endsWith("/sandbox/android/app")) return res.writeHead(200, { "content-type": "application/json" }).end("{}");
  asked.push({ room: url.pathname.split("/")[2], path: url.searchParams.get("path"), as: JSON.parse(Buffer.from((req.headers.authorization ?? "").split(" ")[1]?.split(".").at(-2) ?? "e30", "base64url").toString()) });
  if (state === "ill") return res.writeHead(500).end();
  if (state === "gone" || url.searchParams.get("path") !== APP) return res.writeHead(409, { "content-type": "application/json" }).end(JSON.stringify({ error: "That app isn't there any more." }));
  res.writeHead(200, { "content-type": "application/vnd.android.package-archive", "content-disposition": 'attachment; filename="app-debug.apk"' }).end(BYTES);
});

async function signIn(email) {
  const response = await fetch(`${API}/auth/sign-in/email`, { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json" }, body: JSON.stringify({ email, password: "codechatter123" }) });
  if (!response.ok) throw new Error(`Couldn't sign in ${email}: ${response.status}`);
  const cookie = response.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");
  const ask = async (method, path, body) => {
    const answer = await fetch(`${API}${path}`, { method, headers: { origin: ORIGIN, cookie, ...(body && { "content-type": "application/json" }) }, body: body && JSON.stringify(body) });
    const text = await answer.text();
    return { status: answer.status, body: text.startsWith("{") || text.startsWith("[") ? JSON.parse(text) : text };
  };
  return { ask, id: (await ask("GET", "/me")).body.user.id };
}
/** A phone: nobody's signed in, and its address is its own, so that the limit isn't shared with whoever else is testing. */
const address = `203.0.113.${1 + Math.floor(Math.random() * 250)}`;
async function phone(path, from = address) {
  const answer = await fetch(new URL(path, API), { headers: { "x-forwarded-for": from } });
  const bytes = Buffer.from(await answer.arrayBuffer());
  return { status: answer.status, bytes, text: bytes.length < 1000 ? bytes.toString() : "", headers: answer.headers };
}
const keyOf = (link) => `app-link:${createHash("sha256").update(link.path.split("/").at(-1)).digest("hex")}`;

let child, owner, editor, orgId, room;
let said = "";
try {
  await new Promise((resolve) => runner.listen(0, "127.0.0.1", resolve));
  child = spawn(process.execPath, ["dist/main.js"], {
    cwd: fileURLToPath(new URL("../", import.meta.url)),
    env: { ...process.env, API_PORT: String(PORT), RUNNER_URL: `http://127.0.0.1:${runner.address().port}`, LOG_LEVEL: "info" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => (said += chunk));
  for (let tries = 0; tries < 160 && child.exitCode === null && !(await fetch(`${API}/healthz`).then((res) => res.ok, () => false)); tries += 1) await sleep(250);
  if (child.exitCode !== null) throw new Error(`the API stopped: ${said.slice(-400)}`);

  [owner, editor] = await Promise.all([signIn("test1@codechatter.local"), signIn("test2@codechatter.local")]);
  orgId = (await owner.ask("POST", "/auth/organization/create", { name: "App links", slug: tag })).body.id;
  room = (await owner.ask("POST", "/rooms", { name: "App links", templateId: "blank", visibility: "private", joinPolicy: "invite" })).body.id;
  await db.update(rooms).set({ orgId }).where(eq(rooms.id, room));
  await db.insert(roomMembers).values({ roomId: room, userId: editor.id, role: "editor" });
  const make = (who = owner, path = APP) => who.ask("POST", `/rooms/${room}/sandbox/android/link`, { path });
  const role = (to) => db.update(roomMembers).set({ role: to }).where(and(eq(roomMembers.roomId, room), eq(roomMembers.userId, editor.id)));

  const made = await make();
  const link = made.body;
  const left = Date.parse(link.expiresAt) - Date.now();
  check("a link is made, for fifteen minutes", made.status === 201 && /^\/api\/apps\/[\w-]{32}$/.test(link.path) && left > 14 * 60_000 && left <= 15 * 60_000, made);
  const got = await phone(link.path);
  check("a phone that isn't signed in gets the app, whole", got.status === 200 && got.bytes.equals(BYTES), [got.status, got.bytes.length]);
  check("as an app to install, which nobody keeps or indexes", got.headers.get("content-type") === "application/vnd.android.package-archive" && /^attachment/.test(got.headers.get("content-disposition")) && got.headers.get("cache-control") === "no-store" && /noindex/.test(got.headers.get("x-robots-tag")), Object.fromEntries(got.headers));
  check("the runner is asked for that app in that room, as whoever made the link", asked.at(-1).room === room && asked.at(-1).path === APP && owner.id && asked.at(-1).as.uid === owner.id, asked.at(-1));

  const kept = await redis.get(keyOf(link));
  const seconds = await redis.ttl(keyOf(link));
  check("what's kept goes by itself, and doesn't have the link in it", kept?.includes(APP) && !kept.includes(link.path.split("/").at(-1)) && seconds > 0 && seconds <= 900, [kept, seconds]);
  const logged = said.split("\n").filter((line) => line.includes("/api/apps/"));
  check("the log says that an app was fetched, not by which link", logged.length > 0 && !said.includes(link.path.split("/").at(-1)), logged.at(-1));
  const [note] = await db.select({ data: auditEvents.data, actor: auditEvents.actorId }).from(auditEvents).where(and(eq(auditEvents.orgId, orgId), eq(auditEvents.action, "sandbox.android.link")));
  check("the audit log has who made it, for which app", note?.actor === owner.id && note.data.path === APP && !JSON.stringify(note).includes(link.path), note);

  const wrong = await Promise.all([`/api/apps/${"x".repeat(32)}`, "/api/apps/short", `/api/apps/${encodeURIComponent("../../healthz")}`, `${link.path}x`].map((path) => phone(path)));
  check("a wrong link opens nothing, and says so in words", wrong.every(({ status, text }) => status === 404 && text === "This link has run out. Make a new one in the room."), wrong.map(({ status, text }) => [status, text]));
  const short = (await make()).body;
  await redis.pexpire(keyOf(short), 1);
  await sleep(50);
  check("nor does one that has run out", (await phone(short.path)).status === 404);

  const other = await make(owner, "app/build/outputs/apk/debug/other.apk");
  const missing = await phone(other.body.path);
  check("an app that isn't there any more is said to be gone", missing.status === 410 && /isn't there any more/.test(missing.text), [missing.status, missing.text]);
  state = "ill";
  const ill = await phone(link.path);
  state = "there";
  check("and a room that can't be reached, that it can't", ill.status === 503 && /can't be reached/.test(ill.text), [ill.status, ill.text]);
  const odd = await Promise.all(["", "settings.gradle.kts", "x".repeat(1001) + ".apk", 7].map((path) => make(owner, path)));
  check("only an app can be named", odd.every(({ status }) => status === 400), odd.map(({ status }) => status));

  // Whoever made it.
  const theirs = (await make(editor)).body;
  const before = (await phone(theirs.path)).status;
  await role("viewer");
  const [after, refused, taken] = [(await phone(theirs.path)).status, (await make(editor)).status, (await editor.ask("GET", `/rooms/${room}/sandbox/android/app?path=${encodeURIComponent(APP)}`)).status];
  check("someone who may only look can't make one, or download the app, and the ones they made have closed", before === 200 && after === 404 && refused === 403 && taken === 403, [before, after, refused, taken]);
  await role("editor");
  const back = (await phone(theirs.path)).status;
  await db.delete(roomMembers).where(and(eq(roomMembers.roomId, room), eq(roomMembers.userId, editor.id)));
  check("nor someone who has left the room", back === 200 && (await phone(theirs.path)).status === 404 && (await make(editor)).status === 404, [back, (await make(editor)).status]);
  // A person made for it: they're banned, and nobody else's tests should notice.
  await db.insert(user).values({ id: tag, name: "Someone banned", email: `${tag}@codechatter.local`, emailVerified: true });
  await db.insert(roomMembers).values({ roomId: room, userId: tag, role: "editor" });
  await redis.set(keyOf(theirs), JSON.stringify({ roomId: room, userId: tag, path: APP }), "EX", 60);
  const free = (await phone(theirs.path)).status;
  await db.update(user).set({ banned: true }).where(eq(user.id, tag));
  check("nor someone who's banned", free === 200 && (await phone(theirs.path)).status === 404, free);

  // The room, and its organisation.
  const set = async (fields) => owner.ask("PUT", `/orgs/${orgId}/policy`, { ...((view) => view.policy ?? view)((await owner.ask("GET", `/orgs/${orgId}/policy`)).body), ...fields });
  for (const [name, off] of [["public rooms", { publicRooms: false }], ["guests", { guests: false }]]) {
    await set(off);
    const [shut, none] = [(await phone(link.path)).status, await make()];
    await set({ publicRooms: true, guests: true });
    check(`an organisation without ${name} has no such links, and says why`, shut === 404 && none.status === 403 && /organisation doesn't allow public links/.test(none.body.detail) && (await phone(link.path)).status === 200, [shut, none]);
  }
  await db.update(user).set({ email: `${tag}@guest.codechatter.local` }).where(eq(user.id, tag));
  for (const [name, fields, undo, why] of [
    ["a demo guest's room", { createdBy: tag }, { createdBy: owner.id }, /Rooms in the demo/],
    ["an interview", { kind: "interview" }, { kind: "workspace" }, /interview's room/],
    ["an archived room", { archivedAt: new Date() }, { archivedAt: null }, null],
  ]) {
    await db.update(rooms).set(fields).where(eq(rooms.id, room));
    const [shut, none] = [(await phone(link.path)).status, await make()];
    await db.update(rooms).set(undo).where(eq(rooms.id, room));
    check(`nor has ${name}`, shut === 404 && none.status >= 400 && (!why || (none.status === 403 && why.test(none.body.detail))) && (await phone(link.path)).status === 200, [shut, none]);
  }

  const here = await owner.ask("GET", `/rooms/${room}/sandbox/android/app?path=${encodeURIComponent(APP)}`);
  check("whoever may run code downloads it in the room itself", here.status === 200 && here.body.length > 0);

  const many = [];
  for (let i = 0; i < 8; i += 1) many.push(...(await Promise.all(Array.from({ length: 10 }, () => phone(`/api/apps/${"y".repeat(32)}`, "203.0.113.254")))).map(({ status }) => status));
  check("someone trying links is told to wait, and a phone elsewhere isn't", many.includes(429) && many.every((status) => status === 404 || status === 429) && (await phone(link.path)).status === 200, many.slice(-5));
} catch (error) {
  check("ran to the end", false, error?.stack ?? String(error));
} finally {
  if (room) {
    await owner.ask("DELETE", `/rooms/${room}`).catch(() => {});
    await db.delete(rooms).where(inArray(rooms.id, [room]));
  }
  if (orgId) {
    await db.delete(orgPolicies).where(eq(orgPolicies.orgId, orgId));
    await db.delete(organization).where(eq(organization.id, orgId));
  }
  await db.delete(user).where(eq(user.id, tag));
  child?.kill();
  runner.close();
  redis.disconnect();
  await close();
}
console.log(`\n${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
