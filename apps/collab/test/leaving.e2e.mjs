// Leaving an organisation, by hand: out of its rooms at once with what was open there closed, a room's only owner replaced, and the rooms back on returning.
// Only accounts, an organisation and rooms made here, and removed at the end.
//   node --env-file=../../.env test/leaving.e2e.mjs        (from apps/collab, with the dev stack running)
import { randomBytes, randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

import { hashPassword } from "@codechatter/auth";
import { createDb, schema } from "@codechatter/db";
import { HocuspocusProvider, HocuspocusProviderWebsocket } from "@hocuspocus/provider";
import { and, eq, inArray, like } from "drizzle-orm";
import WebSocket from "ws";
import * as Y from "yjs";

const BASE = process.env.APP_URL ?? "http://localhost:8080";
if (process.env.NODE_ENV === "production" || !["localhost", "127.0.0.1"].includes(new URL(BASE).hostname)) throw new Error("LocalDevelopmentOnly");
const database = createDb(process.env.DATABASE_URL, { max: 2 });
const { db } = database;
const { account, auditEvents, interviews, invitation, member, notifications, organization, roomMembers, rooms, user } = schema;
const stamp = `${Date.now().toString(36)}${randomBytes(2).toString("hex")}`;
const password = `Data-${randomBytes(18).toString("base64url")}!`;
const person = (label) => ({ id: randomUUID(), name: `${label} ${stamp}`, email: `sec-leave-${label}-${stamp}@codechatter.local` });
const [boss, second, leaver, colleague] = ["boss", "second", "leaver", "colleague"].map(person);
const people = [boss, second, leaver, colleague];
const code = () => `Z${randomBytes(3).toString("hex").slice(0, 5).toUpperCase()}`;
const [onlyTheirs, shared, asked, thrownOut, elsewhere, theirInterview, asCandidate] = Array.from({ length: 7 }, code);
const orgId = `leave-${stamp}`;
const otherOrg = `leave-other-${stamp}`;
const orgs = [orgId, otherOrg, ...people.map((who) => `personal-${who.id}`)];
const results = [];
const check = (name, ok, detail = "") => {
  results.push(Boolean(ok));
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || !detail ? "" : `  — ${String(detail).slice(0, 400)}`}`);
};
async function until(ask, ms = 10_000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) if (await ask()) return true;
  return false;
}
async function signIn(who) {
  const response = await fetch(`${BASE}/api/auth/sign-in/email`, { method: "POST", headers: { "content-type": "application/json", origin: BASE }, body: JSON.stringify({ email: who.email, password }) });
  if (!response.ok) throw new Error(`couldn't sign in: ${response.status}`);
  const cookie = response.headers.getSetCookie().map((each) => each.split(";")[0]).join("; ");
  const call = async (path, method = "GET", body) => {
    const reply = await fetch(`${BASE}/api/${path}`, { method, headers: { origin: BASE, cookie, ...(body && { "content-type": "application/json" }) }, ...(body && { body: JSON.stringify(body) }) });
    const text = await reply.text();
    return { status: reply.status, text, body: /^[[{]/.test(text) ? JSON.parse(text) : null };
  };
  return Object.assign(call, { cookie });
}
const open = [];
function editor(roomId, cookie) {
  class CookieSocket extends WebSocket {
    constructor(url, protocols) { super(url, protocols, { headers: { cookie, origin: BASE } }); }
  }
  const document = new Y.Doc();
  const websocketProvider = new HocuspocusProviderWebsocket({ url: `${BASE.replace(/^http/, "ws")}/collab`, WebSocketPolyfill: CookieSocket, maxAttempts: 5 });
  const provider = new HocuspocusProvider({ websocketProvider, name: `room:${roomId}:files`, document, token: "session" });
  const peer = { synced: 0, denied: 0, close() { provider.destroy(); websocketProvider.destroy(); document.destroy(); } };
  provider.on("synced", () => { peer.synced += 1; });
  provider.on("authenticationFailed", () => { peer.denied += 1; });
  provider.attach();
  open.push(peer);
  return peer;
}
const inRoom = async (roomId, who) => {
  const [row] = await db.select({ role: roomMembers.role, status: roomMembers.status }).from(roomMembers).where(and(eq(roomMembers.roomId, roomId), eq(roomMembers.userId, who.id)));
  return row ? `${row.role} ${row.status}` : "none";
};
const membership = async (who) => (await db.select().from(member).where(and(eq(member.organizationId, orgId), eq(member.userId, who.id))))[0];
const logged = (action) => db.select().from(auditEvents).where(and(eq(auditEvents.orgId, orgId), eq(auditEvents.action, action)));

try {
  const hash = await hashPassword(password);
  const long = (days) => ({ createdAt: new Date(Date.now() - days * 86_400_000) });
  await db.insert(user).values(people.map((who) => ({ ...who, emailVerified: true })));
  await db.insert(account).values(people.map((who) => ({ id: randomUUID(), userId: who.id, accountId: who.id, providerId: "credential", password: hash })));
  await db.insert(organization).values([
    ...people.map((who) => ({ id: `personal-${who.id}`, name: `${who.name}'s`, slug: `u-${who.id}`, ...long(9) })),
    { id: orgId, name: `Company ${stamp}`, slug: orgId, ...long(9) },
    { id: otherOrg, name: `Other ${stamp}`, slug: otherOrg, ...long(9) },
  ]);
  await db.insert(member).values([
    ...people.map((who) => ({ id: randomUUID(), organizationId: `personal-${who.id}`, userId: who.id, role: "owner", ...long(9) })),
    { id: randomUUID(), organizationId: orgId, userId: second.id, role: "owner", ...long(2) },
    { id: randomUUID(), organizationId: orgId, userId: boss.id, role: "owner", ...long(8) },
    { id: randomUUID(), organizationId: orgId, userId: leaver.id, role: "admin", ...long(7) },
    { id: randomUUID(), organizationId: orgId, userId: colleague.id, role: "member", ...long(7) },
    { id: randomUUID(), organizationId: otherOrg, userId: leaver.id, role: "member", ...long(7) },
  ]);
  const room = (id, name, extra = {}) => ({ id, orgId, name, createdBy: leaver.id, ...extra });
  await db.insert(rooms).values([
    room(onlyTheirs, "Only theirs"), room(shared, "Shared"), room(asked, "Asked to join"), room(thrownOut, "Thrown out of"),
    room(elsewhere, "Another organisation's", { orgId: otherOrg }), room(theirInterview, "Interviewing", { kind: "interview" }), room(asCandidate, "Being interviewed", { kind: "interview" }),
  ]);
  await db.insert(roomMembers).values([
    { roomId: onlyTheirs, userId: leaver.id, role: "owner" }, { roomId: onlyTheirs, userId: colleague.id, role: "editor" },
    { roomId: shared, userId: colleague.id, role: "owner" }, { roomId: shared, userId: leaver.id, role: "editor" },
    { roomId: asked, userId: colleague.id, role: "owner" }, { roomId: asked, userId: leaver.id, role: "editor", status: "pending" },
    { roomId: thrownOut, userId: colleague.id, role: "owner" }, { roomId: thrownOut, userId: leaver.id, role: "editor", status: "removed" },
    { roomId: elsewhere, userId: leaver.id, role: "owner" },
    { roomId: theirInterview, userId: leaver.id, role: "interviewer" },
    { roomId: asCandidate, userId: colleague.id, role: "interviewer" }, { roomId: asCandidate, userId: leaver.id, role: "candidate" },
  ]);
  const [asBoss, asLeaver, asColleague] = await Promise.all([boss, leaver, colleague].map(signIn));

  check("they can open the organisation's rooms before", (await asLeaver(`rooms/${shared}`)).status === 200);
  const [theirs, others] = [editor(shared, asLeaver.cookie), editor(shared, asColleague.cookie)];
  check("and have one open, with someone else in it", await until(() => theirs.synced === 1 && others.synced === 1), `${theirs.synced} ${others.synced}`);

  // Taken out.
  const row = await membership(leaver);
  const removed = await asBoss("auth/organization/remove-member", "POST", { memberIdOrEmail: row.id, organizationId: orgId });
  check("an owner takes them out of the organisation", removed.status === 200 && !(await membership(leaver)), removed.text);
  check("their open editor closes and can't come back", await until(() => theirs.denied > 0), theirs.denied);
  check("nobody else's does", others.synced === 1 && others.denied === 0, `${others.synced} ${others.denied}`);
  check("the room is gone for them", (await asLeaver(`rooms/${shared}`)).status === 404);
  check("and out of their list, but for the other organisation's", await asLeaver("rooms").then(({ body }) => {
    const seen = JSON.stringify(body);
    return !seen.includes(shared) && !seen.includes(onlyTheirs) && seen.includes(elsewhere);
  }));
  check("the other organisation's room is still theirs", (await inRoom(elsewhere, leaver)) === "owner active" && (await asLeaver(`rooms/${elsewhere}`)).status === 200);
  check("a request to join is dropped", (await inRoom(asked, leaver)) === "none", await inRoom(asked, leaver));
  check("an interview they're the candidate in goes on", (await inRoom(asCandidate, leaver)) === "candidate active");

  // Who runs their rooms now.
  check("a room only they owned goes to the owner who's been there longest", (await inRoom(onlyTheirs, boss)) === "owner active" && (await inRoom(onlyTheirs, second)) === "none", await inRoom(onlyTheirs, boss));
  check("who can open it", (await asBoss(`rooms/${onlyTheirs}`)).status === 200);
  check("an interview only they ran does too, as its interviewer", (await inRoom(theirInterview, boss)) === "interviewer active");
  check("a room with another owner doesn't", (await inRoom(shared, boss)) === "none");
  const told = await db.select().from(notifications).where(eq(notifications.userId, boss.id));
  check("they're told once, for both rooms", told.length === 1 && told[0].type === "room.handed" && told[0].payload.rooms === 2 && told[0].actorId === leaver.id, JSON.stringify(told));
  check("the log says who took them out", await until(async () => (await logged("org.member.remove")).some((entry) => entry.actorId === boss.id && entry.targetId === leaver.id)));
  check("and which rooms changed hands", (await logged("room.handed")).map((entry) => entry.targetId).sort().join() === [onlyTheirs, theirInterview].sort().join());

  // Back.
  await db.insert(invitation).values({ id: `inv-${stamp}`, organizationId: orgId, email: leaver.email, role: "member", status: "pending", expiresAt: new Date(Date.now() + 3600_000), inviterId: boss.id, createdAt: new Date() });
  const back = await asLeaver("auth/organization/accept-invitation", "POST", { invitationId: `inv-${stamp}` });
  check("invited again, they come back", back.status === 200 && (await membership(leaver))?.role === "member", back.text);
  check("to the rooms they had, as what they were", (await inRoom(shared, leaver)) === "editor active" && (await inRoom(onlyTheirs, leaver)) === "owner active" && (await inRoom(theirInterview, leaver)) === "interviewer active");
  check("but not to one they'd been thrown out of", (await inRoom(thrownOut, leaver)) === "removed" || (await inRoom(thrownOut, leaver)) === "editor removed", await inRoom(thrownOut, leaver));
  check("they can open it", (await asLeaver(`rooms/${shared}`)).status === 200);

  // By themselves.
  const left = await asLeaver("auth/organization/leave", "POST", { organizationId: orgId });
  check("leaving by themselves does the same", left.status === 200 && (await inRoom(shared, leaver)) === "editor removed", left.text);
  check("with nothing handed over this time: the room has another owner now", (await logged("room.handed")).length === 2);
  check("and the log says they left", await until(async () => (await logged("org.member.leave")).some((entry) => entry.actorId === leaver.id)));

  // The last owner.
  await asBoss("auth/organization/remove-member", "POST", { memberIdOrEmail: (await membership(second)).id, organizationId: orgId });
  const last = await asBoss("auth/organization/leave", "POST", { organizationId: orgId });
  check("the last owner still can't leave, and keeps their rooms", last.status === 400 && (await inRoom(onlyTheirs, boss)) === "owner active", last.text);
} catch (error) {
  check("the run didn't stop early", false, error?.stack ?? error);
} finally {
  for (const peer of open) peer.close();
  await db.delete(interviews).where(inArray(interviews.roomId, [theirInterview, asCandidate]));
  await db.delete(organization).where(inArray(organization.id, orgs));
  await db.delete(user).where(like(user.email, `sec-leave-%-${stamp}@codechatter.local`));
  await database.close();
}
console.log(`\n${results.filter(Boolean).length}/${results.length} passed`);
process.exit(results.every(Boolean) ? 0 : 1);
