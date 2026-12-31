// A person's own data: the file they can download, and deleting their account: what has to be settled first, what goes, what stays with others.
// Only accounts, an organisation and rooms made here, and removed at the end.
//   node --env-file=../../.env test/account-data.e2e.mjs        (from apps/api, with the dev stack running)
import { randomBytes, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { setTimeout as sleep } from "node:timers/promises";

import { hashPassword } from "@codechatter/auth";
import { createDb, schema } from "@codechatter/db";
import { eq, inArray, like, or } from "drizzle-orm";
import { Redis } from "ioredis";


const { io } = createRequire(new URL("../../web/package.json", import.meta.url))("socket.io-client");
const BASE = process.env.APP_URL ?? "http://localhost:8080";
if (process.env.NODE_ENV === "production" || !["localhost", "127.0.0.1"].includes(new URL(BASE).hostname)) throw new Error("LocalDevelopmentOnly");
const redis = new Redis(process.env.VALKEY_URL, { maxRetriesPerRequest: 2 });
const database = createDb(process.env.DATABASE_URL, { max: 2 });
const { db } = database;
const { account, auditEvents, docSnapshots, member, messages, organization, roomMembers, rooms, user } = schema;
const stamp = `${Date.now().toString(36)}${randomBytes(2).toString("hex")}`;
const password = `Data-${randomBytes(18).toString("base64url")}!`;
const person = (label) => ({ id: randomUUID(), name: `${label} ${stamp}`, email: `sec-data-${label}-${stamp}@codechatter.local` });
const leaver = person("leaver");
const colleague = person("colleague");
const social = person("social");
const people = [leaver, colleague, social];
const code = () => `Z${randomBytes(3).toString("hex").slice(0, 5).toUpperCase()}`;
const [alone, shared, team, inTeam] = [code(), code(), code(), code()];
const personal = (who) => `personal-${who.id}`;
const teamOrg = `data-${stamp}`;
const results = [];
const check = (name, ok, detail = "") => {
  results.push(Boolean(ok));
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || !detail ? "" : `  — ${String(detail).slice(0, 400)}`}`);
};
async function signIn(who) {
  const response = await fetch(`${BASE}/api/auth/sign-in/email`, { method: "POST", headers: { "content-type": "application/json", origin: BASE }, body: JSON.stringify({ email: who.email, password }) });
  if (!response.ok) throw new Error(`couldn't sign in: ${response.status}`);
  const cookie = response.headers.getSetCookie().map((each) => each.split(";")[0]).join("; ");
  const call = async (path, method = "GET", body) => {
    const reply = await fetch(`${BASE}/api/${path}`, { method, headers: { origin: BASE, cookie, ...(body && { "content-type": "application/json" }) }, ...(body && { body: JSON.stringify(body) }) });
    const text = await reply.text();
    return { status: reply.status, headers: reply.headers, text, body: text.startsWith("{") ? JSON.parse(text) : null };
  };
  return Object.assign(call, { cookie });
}
const ids = (rows) => rows.map((row) => row.id).sort();

try {
  const hash = await hashPassword(password);
  const at = { createdAt: new Date() };
  await db.insert(user).values(people.map((who) => ({ ...who, emailVerified: true })));
  await db.insert(account).values(people.map((who) => ({ id: randomUUID(), userId: who.id, accountId: who.id, providerId: "credential", password: hash })));
  await db.insert(organization).values([...people.map((who) => ({ id: personal(who), name: `${who.name}'s`, slug: `u-${who.id}`, ...at })), { id: teamOrg, name: `Team ${stamp}`, slug: teamOrg, ...at }]);
  await db.insert(member).values([
    ...people.map((who) => ({ id: randomUUID(), organizationId: personal(who), userId: who.id, role: "owner", ...at })),
    { id: randomUUID(), organizationId: teamOrg, userId: leaver.id, role: "owner", ...at },
    { id: randomUUID(), organizationId: teamOrg, userId: colleague.id, role: "member", ...at },
  ]);
  await db.insert(rooms).values([
    { id: alone, orgId: personal(leaver), name: "Only mine", createdBy: leaver.id },
    { id: shared, orgId: personal(leaver), name: "Ours", createdBy: leaver.id },
    { id: team, orgId: teamOrg, name: "Team's", createdBy: colleague.id },
    { id: inTeam, orgId: teamOrg, name: "Not theirs", createdBy: colleague.id },
  ]);
  await db.insert(roomMembers).values([
    { roomId: alone, userId: leaver.id, role: "owner" },
    { roomId: shared, userId: leaver.id, role: "owner" },
    { roomId: shared, userId: colleague.id, role: "editor" },
    { roomId: team, userId: colleague.id, role: "owner" },
    { roomId: team, userId: leaver.id, role: "editor" },
    { roomId: inTeam, userId: colleague.id, role: "owner" },
  ]);
  await db.insert(messages).values([{ roomId: team, userId: leaver.id, body: `from the leaver ${stamp}` }, { roomId: team, userId: colleague.id, body: `from the colleague ${stamp}` }]);
  const state = Buffer.from([0, 0]);
  await db.insert(docSnapshots).values([`room:${alone}:files`, `room:${team}:mine:${leaver.id}`, `room:${team}:mine:${colleague.id}`].map((docName) => ({ docName, seq: 0, state })));

  const [mine, other] = [await signIn(leaver), await signIn(colleague)];
  await db.insert(auditEvents).values({ orgId: teamOrg, actorId: leaver.id, action: "room.update", targetType: "room", targetId: team, ip: "10.1.2.3", userAgent: "a browser" });

  // The file.
  const file = await mine("me/export");
  check("the export is a file to save", file.status === 200 && /attachment; filename="codechatter-my-data\.json"/.test(file.headers.get("content-disposition") ?? ""), file.text);
  check("the room's welcome card isn't put away for someone new", (await mine("me")).body?.roomWelcomeDone === false);
  check("putting it away is kept with the account, and isn't taken for saved editor settings", (await mine("me/room-welcome", "PUT", { done: true })).status === 204 && (await mine("me")).body?.roomWelcomeDone === true && (await mine("me/settings")).body?.settings === null);
  await mine("me/settings", "PUT", { editor: { fontSize: 15 }, themes: [] });
  check("saving the editor's settings doesn't bring it back, and only yes or no is taken", (await mine("me")).body?.roomWelcomeDone === true && (await mine("me/room-welcome", "PUT", { done: "yes" })).status === 400);
  check("it's nobody else's", (await other("me")).body?.roomWelcomeDone === false);
  check("it has their profile, rooms, organisations and messages", file.body?.profile.email === leaver.email && file.body.rooms.length === 3 && file.body.organisations.length === 2 && file.body.messages.length === 1, file.text);
  check("and what they did, with where from", file.body?.activity.some((event) => event.action === "room.update" && event.ip === "10.1.2.3"));
  check("nobody else's messages, and no secrets", !file.text.includes("from the colleague") && !file.text.includes(hash) && !/"(token|password|secret|sealed)"/i.test(file.text));
  check("signed out, there's nothing", (await fetch(`${BASE}/api/me/export`)).status === 401 && (await fetch(`${BASE}/api/me/deletion`)).status === 401);

  // What stands in the way.
  let plan = (await mine("me/deletion")).body;
  check("a room and an organisation need another owner first", plan?.blockers.map((each) => each.id).sort().join() === [shared, teamOrg].sort().join(), JSON.stringify(plan));
  check("the room nobody else is in would go", ids(plan?.rooms ?? []).join() === alone, JSON.stringify(plan));
  const confirmed = { email: leaver.email, password };
  check("so it's refused", (await mine("me/delete", "POST", confirmed)).status === 409);
  await db.update(roomMembers).set({ role: "owner" }).where(eq(roomMembers.userId, colleague.id));
  await db.update(member).set({ role: "owner" }).where(eq(member.organizationId, teamOrg));
  plan = (await mine("me/deletion")).body;
  check("with other owners, nothing does, and the shared room says whose it becomes", plan?.blockers.length === 0 && plan.moves[0]?.id === shared && plan.moves[0].to === colleague.name, JSON.stringify(plan));

  // It takes the right words from the right person.
  check("a wrong email is refused", (await mine("me/delete", "POST", { ...confirmed, email: colleague.email })).status === 400);
  check("a wrong password is refused", (await mine("me/delete", "POST", { ...confirmed, password: "nope" })).status === 403);
  check("no password is refused", (await mine("me/delete", "POST", { email: leaver.email })).status === 403);

  // Done, with something of theirs still open.
  const socket = io(BASE, { path: "/socket.io", transports: ["websocket"], extraHeaders: { cookie: mine.cookie, origin: BASE }, reconnection: false });
  const opened = await new Promise((resolve) => {
    socket.on("connect", () => resolve(true));
    socket.on("connect_error", () => resolve(false));
    setTimeout(() => resolve(false), 8_000).unref();
  });
  const closed = new Promise((resolve) => {
    socket.on("disconnect", () => resolve(true));
    setTimeout(() => resolve(false), 8_000).unref();
  });
  const gone = await mine("me/delete", "POST", confirmed);
  check("then the account is deleted", gone.status === 204, gone.text);
  check("what they had open closes", opened && (await closed), `opened: ${opened}`);
  check("their session is over, and they can't sign in", (await mine("me")).status === 401 && (await signIn(leaver).then(() => false, () => true)));
  const left = ids(await db.select({ id: rooms.id }).from(rooms).where(inArray(rooms.id, [alone, shared, team, inTeam])));
  check("their own room is gone, and the others stay", left.join() === [shared, team, inTeam].sort().join(), left.join());
  check("the shared room is in its other owner's workspace", (await db.select({ org: rooms.orgId }).from(rooms).where(eq(rooms.id, shared)))[0]?.org === personal(colleague));
  check("who can still open it", (await other(`rooms/${shared}`)).status === 200);
  const orgs = ids(await db.select({ id: organization.id }).from(organization).where(inArray(organization.id, [personal(leaver), teamOrg])));
  check("their workspace is gone, not the team", orgs.join() === teamOrg, orgs.join());
  const said = await db.select({ body: messages.body, by: messages.userId }).from(messages).where(eq(messages.roomId, team));
  check("what they said stays, without their name", said.length === 2 && said.find((row) => row.body.startsWith("from the leaver"))?.by === null, JSON.stringify(said));
  const documents = (await db.select({ name: docSnapshots.docName }).from(docSnapshots).where(or(like(docSnapshots.docName, `room:${alone}:%`), like(docSnapshots.docName, `room:${team}:mine:%`)))).map((row) => row.name);
  check("their private notes and room's documents are gone, not anyone else's", documents.join() === `room:${team}:mine:${colleague.id}`, documents.join());
  await sleep(300);
  const log = await db.select().from(auditEvents).where(eq(auditEvents.orgId, teamOrg));
  check("the team's log keeps what happened, without where they were", log.some((row) => row.action === "room.update" && row.ip === null && row.actorId === null) && log.some((row) => row.action === "account.delete"), JSON.stringify(log.map((row) => [row.action, row.ip])));

  // Someone who signs in with Google or GitHub has no password: a new sign-in stands in for one.
  const theirs = await signIn(social);
  await db.update(account).set({ providerId: "github", password: null }).where(eq(account.userId, social.id));
  check("without a password, a recent sign-in is asked for", (await theirs("me/deletion")).body?.confirmWith === "recent-sign-in");
  // An hour goes by, as far as the session kept in Valkey knows.
  const token = decodeURIComponent(/session_token=([^;]+)/.exec(theirs.cookie)[1]).split(".")[0];
  const kept = JSON.parse(await redis.get(`ba:${token}`));
  const createdAt = kept.session.createdAt;
  const setAge = (value) => redis.set(`ba:${token}`, JSON.stringify({ ...kept, session: { ...kept.session, createdAt: value } }), "EX", 600);
  await setAge(new Date(Date.now() - 3_600_000));
  check("an old one won't do", (await theirs("me/deletion")).body?.recentSignIn === false && (await theirs("me/delete", "POST", { email: social.email })).status === 403);
  await setAge(createdAt);
  check("a recent one will", (await theirs("me/delete", "POST", { email: social.email })).status === 204);
} catch (error) {
  check("ran to the end", false, error.stack);
} finally {
  const everyone = people.map((who) => who.id);
  await db.delete(organization).where(inArray(organization.id, [...people.map(personal), teamOrg]));
  await db.delete(user).where(inArray(user.id, everyone));
  await db.delete(docSnapshots).where(or(...[alone, shared, team, inTeam].map((id) => like(docSnapshots.docName, `room:${id}:%`))));
  check("nothing of this test is left", (await db.select({ id: rooms.id }).from(rooms).where(inArray(rooms.id, [alone, shared, team, inTeam]))).length === 0 && (await db.select({ id: user.id }).from(user).where(inArray(user.id, everyone))).length === 0);
  await database.close();
  redis.disconnect();
}
console.log(`\n${results.filter(Boolean).length}/${results.length} passed`);
process.exit(results.every(Boolean) ? 0 : 1);
