// An organisation's policies on what's open and what opens next, in a throwaway organisation with a throwaway room: guests, two-factor sign-in,
// public rooms, the AI and the internet, refused by the API and by collab, and closing the editors and terminals of whoever a new rule keeps out.
//   node --env-file=../../.env test/policies.e2e.mjs        (from apps/collab, with the dev stack running)
import { randomUUID } from "node:crypto";

import { signServiceToken } from "@codechatter/auth/service-token";
import { createDb, schema } from "@codechatter/db";
import { HocuspocusProvider, HocuspocusProviderWebsocket } from "@hocuspocus/provider";
import { eq, inArray } from "drizzle-orm";
import WebSocket from "ws";
import * as Y from "yjs";

const ORIGIN = process.env.APP_URL ?? "http://localhost:8080";
const WS_ORIGIN = ORIGIN.replace(/^http/, "ws");
const results = [];
const record = (name, ok, detail = "") => {
  results.push(Boolean(ok));
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  — ${String(detail).replace(/\s+/g, " ").slice(0, 200)}` : ""}`);
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(probe, ms = 8000) {
  const end = Date.now() + ms;
  for (;;) {
    if (await probe()) return true;
    if (Date.now() > end) return false;
    await sleep(50);
  }
}

async function signIn(email) {
  const res = await fetch(`${ORIGIN}/api/auth/sign-in/email`, { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json" }, body: JSON.stringify({ email, password: "codechatter123" }) });
  if (!res.ok) throw new Error(`sign-in ${email}: ${res.status}`);
  return res.headers.getSetCookie().map((cookie) => cookie.split(";")[0]).join("; ");
}
async function api(cookie, path, method = "GET", body) {
  const res = await fetch(`${ORIGIN}${path}`, { method, headers: { origin: ORIGIN, cookie, ...(body !== undefined && { "content-type": "application/json" }) }, ...(body !== undefined && { body: JSON.stringify(body) }) });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

const open = [];
/** A browser-like editor connection. It reconnects, as a browser does. */
function editor(room, cookie) {
  class CookieSocket extends WebSocket {
    constructor(url, protocols) {
      super(url, protocols, { headers: { cookie, origin: ORIGIN } });
    }
  }
  const socket = new HocuspocusProviderWebsocket({ url: `${WS_ORIGIN}/collab`, WebSocketPolyfill: CookieSocket, maxAttempts: 20 });
  const provider = new HocuspocusProvider({ websocketProvider: socket, name: `room:${room}:files`, document: new Y.Doc(), token: "cookie" });
  provider.attach();
  const connection = { synced: 0, denied: 0, close: () => (provider.destroy(), socket.destroy()) };
  provider.on("synced", () => (connection.synced += 1));
  provider.on("authenticationFailed", () => (connection.denied += 1));
  open.push(connection);
  return connection;
}

const { db, close } = createDb(process.env.DATABASE_URL, { max: 2 });
const OPEN = { requireTwoFactor: false, publicRooms: true, guests: true, ai: true, aiEdits: true, internet: true, aiMonthlyTokens: null, sandboxMonthlyHours: null, chatDays: null, auditDays: null, unusedRoomDays: null };
let orgId = null;
let people = [];
try {
  const [c1, c2] = await Promise.all([signIn("test1@codechatter.local"), signIn("test2@codechatter.local")]);
  const [me1, me2] = await Promise.all([api(c1, "/api/me"), api(c2, "/api/me")]);
  // Their two-factor marks change for a moment below, and go back whatever happens.
  people = await db.select({ id: schema.user.id, on: schema.user.twoFactorEnabled }).from(schema.user).where(inArray(schema.user.id, [me1.body.user.id, me2.body.user.id]));
  const mark = (id, on) => db.update(schema.user).set({ twoFactorEnabled: on }).where(eq(schema.user.id, id));

  const slug = `e2e-policy-${Date.now().toString(36)}`;
  const org = await api(c1, "/api/auth/organization/create", "POST", { name: "Policy test", slug });
  if (!org.body?.id) throw new Error(`organisation: ${org.status}`);
  orgId = org.body.id;
  await api(c1, "/api/auth/organization/set-active", "POST", { organizationId: orgId });
  const set = (policy) => api(c1, `/api/orgs/${orgId}/policy`, "PUT", { ...OPEN, ...policy });
  const made = (await api(c1, "/api/rooms", "POST", { name: "Policy room", description: "", templateId: "blank", visibility: "private", joinPolicy: "invite" })).body;
  const room = made.id;
  const opens = async (cookie) => (await api(cookie, `/api/rooms/${room}`)).status;
  const stored = await db.query.rooms.findFirst({ where: eq(schema.rooms.id, room), columns: { orgId: true } });
  record("the room belongs to the new organisation", stored?.orgId === orgId);

  await api(c2, "/api/rooms/join", "POST", { code: room, inviteToken: made.inviteToken });
  const [mine, theirs] = [editor(room, c1), editor(room, c2)];
  record("with no rules, a guest edits beside the owner", await until(() => mine.synced && theirs.synced));

  record("someone outside can't read or change the policy", (await api(c2, `/api/orgs/${orgId}/policy`)).status === 403 && (await api(c2, `/api/orgs/${orgId}/policy`, "PUT", OPEN)).status === 403);
  const view = await api(c1, `/api/orgs/${orgId}/policy`);
  record("an admin sees who a rule would touch", view.body.effect.guests === 1 && view.body.effect.membersWithoutTwoFactor === 1, JSON.stringify(view.body.effect));
  record("half a policy is refused", (await api(c1, `/api/orgs/${orgId}/policy`, "PUT", { ai: false })).status === 400);

  // Guests.
  await set({ guests: false });
  record("guests off: the guest's editor closes, and collab won't have it back", await until(() => theirs.denied > 0), `denied ${theirs.denied}`);
  record("the owner's editor comes back", await until(() => mine.synced > 1 && mine.denied === 0), `synced ${mine.synced}`);
  const refused = await api(c2, `/api/rooms/${room}`);
  record("the API says why", refused.status === 403 && refused.body.code === "policy.guests", refused.body.detail);
  record("and the owner still opens it", (await opens(c1)) === 200);
  const another = (await api(c1, "/api/rooms", "POST", { name: "Policy room two", description: "", templateId: "blank", visibility: "public", joinPolicy: "open" })).body;
  record("an invite link doesn't let a guest in", (await api(c2, "/api/rooms/join", "POST", { code: another.id, inviteToken: another.inviteToken })).status === 403);
  const listed = async () => (await api(c2, "/api/rooms/explore?q=Policy%20room%20two")).body;
  const inExplore = async () => JSON.stringify(await listed()).includes(another.id);
  record("nor is a public room listed for others", !(await inExplore()));

  // Public rooms.
  await set({});
  record("rules off: listed and open to visitors again", (await inExplore()) && (await api(c2, `/api/rooms/${another.id}`)).status === 200 && (await opens(c2)) === 200);
  const visitor = editor(another.id, c2);
  await until(() => visitor.synced);
  await set({ publicRooms: false });
  record("public rooms off: a visitor's editor closes, and the room is private", (await until(() => visitor.denied > 0)) && (await api(c2, `/api/rooms/${another.id}`)).status === 404 && !(await inExplore()));
  record("a member's invitation still works", (await opens(c2)) === 200);
  record("no new public room", (await api(c1, "/api/rooms", "POST", { name: "No", description: "", templateId: "blank", visibility: "public", joinPolicy: "open" })).status === 403 && (await api(c1, `/api/rooms/${room}`, "PATCH", { visibility: "public" })).status === 403);

  // Two-factor sign-in.
  record("an admin without two-factor can't ask it of everyone", (await set({ requireTwoFactor: true })).status === 409);
  await mark(me1.body.user.id, true);
  const before = editor(room, c2);
  await until(() => before.synced);
  record("with their own on, they can", (await set({ requireTwoFactor: true })).status === 200);
  record("two-factor: whoever hasn't got it is closed out", await until(() => before.denied > 0));
  const need = await api(c2, `/api/rooms/${room}`);
  record("and told what to do", need.status === 403 && need.body.code === "policy.two-factor", need.body.detail);
  await mark(me2.body.user.id, true);
  const after = editor(room, c2);
  record("with it on, they're back", (await opens(c2)) === 200 && (await until(() => after.synced)));

  // The AI and the internet.
  await set({ ai: false, aiEdits: false, internet: false });
  const complete = await api(c1, `/api/rooms/${room}/ai/complete`, "POST", { path: "a.js", language: "javascript", prefix: "const a = ", suffix: "" });
  const installs = await api(c1, `/api/rooms/${room}/sandbox/installs`, "PUT");
  const internet = await api(c1, `/api/rooms/${room}/automations/internet`, "PUT", { services: [], hosts: ["example.com"] });
  record("AI off: suggestions are refused", complete.status === 403, complete.body.detail);
  record("internet off: package installs and automations' hosts are refused", installs.status === 403 && internet.status === 403, installs.body.detail);
  record("and the room says so to its page", JSON.stringify((await api(c1, `/api/rooms/${room}`)).body.policy) === JSON.stringify({ publicRooms: true, publicPages: "allowed", ai: false, aiEdits: false, internet: false }));

  // The month's budget for the AI, and what's been used.
  await db.insert(schema.usageDaily).values([
    { orgId, day: new Date().toISOString().slice(0, 10), kind: "ai", roomId: room, userId: me1.body.user.id, count: 3, tokens: 4_000 },
    { orgId, day: new Date().toISOString().slice(0, 10), kind: "ai-code", roomId: room, count: 2, tokens: 1_000, estimated: true },
    { orgId, day: "2020-01-31", kind: "ai", roomId: room, userId: me1.body.user.id, count: 9, tokens: 900_000 },
  ]);
  const suggest = async () => (await api(c1, `/api/rooms/${room}/ai/complete`, "POST", { path: "a.js", language: "javascript", prefix: "const a = ", suffix: "" }));
  await set({ aiMonthlyTokens: 5_001 });
  const within = await suggest();
  await set({ aiMonthlyTokens: 5_000 });
  const spent = await suggest();
  record("the AI answers within the month's budget, and pauses once it's used", within.status !== 429 && within.status !== 403 && spent.status === 429, `${within.status}, then ${spent.status} ${spent.body.detail}`);
  const used = (await api(c1, `/api/orgs/${orgId}/usage?days=7`)).body;
  record("usage adds up by day, room and person, with code's calls as nobody's", used.days.length === 7 && used.days.at(-1).aiTokens === 5_000 && used.totals.aiRequests === 5 && used.totals.people === 1 && used.rooms[0].name === "Policy room" && used.people.length === 2 && used.people[1].id === null && used.estimated, JSON.stringify(used.totals));
  record("beside the budget, for this month only", used.month.aiTokens === 5_000 && used.month.budget === 5_000);
  // How long the sandbox was up, as the runner reports it (apps/runner/src/sandbox-hours.ts), straight to the API: the proxy keeps this address shut.
  const today = new Date().toISOString().slice(0, 10);
  const report = (sub, body) => fetch(`${process.env.API_INTERNAL_URL ?? "http://127.0.0.1:4000"}/api/internal/usage/sandboxes`, { method: "POST", headers: { authorization: `Bearer ${signServiceToken(process.env.SERVICE_SECRET, { aud: "api", sub }, 60)}`, "content-type": "application/json" }, body: JSON.stringify(body) }).then((res) => res.status);
  const [first, second] = [300_000, 240_000].map((ms) => ({ id: randomUUID(), day: today, rooms: [{ room, ms }, { room: "ZZZZZ9", ms: 60_000 }] }));
  const answers = [await report("runner", first), await report("runner", first), await report("runner", second), await report(room, { ...second, id: randomUUID() }), await report("runner", { ...second, rooms: [] })];
  const up = (await api(c1, `/api/orgs/${orgId}/usage?days=7`)).body;
  record("sandbox hours add up from the runner's reports, a repeated one once, and only from the runner", answers.join() === "204,204,204,401,400" && up.totals.sandboxSeconds === 540 && up.days.at(-1).sandboxSeconds === 540 && up.rooms[0].sandboxSeconds === 540, `${answers} ${up.totals.sandboxSeconds}`);
  record("and change nothing about runs, the AI or who was here", up.totals.runs === used.totals.runs && up.totals.runSeconds === used.totals.runSeconds && up.totals.people === 1 && up.people.length === 2);
  record("which others can't see", (await api(c2, `/api/orgs/${orgId}/usage`)).status === 403);

  const events = await db.select({ data: schema.auditEvents.data }).from(schema.auditEvents).where(eq(schema.auditEvents.orgId, orgId));
  record("each change is in the audit log, with what changed", events.some((event) => event.data?.guests === false && !("ai" in event.data)), `${events.length} events`);
} catch (error) {
  record("ran to the end", false, error.stack);
} finally {
  for (const connection of open) connection.close();
  for (const person of people) await db.update(schema.user).set({ twoFactorEnabled: person.on }).where(eq(schema.user.id, person.id));
  // Its rooms, members and policy go with it.
  if (orgId) await db.delete(schema.organization).where(eq(schema.organization.id, orgId));
  await close();
}
console.log(`\n${results.filter(Boolean).length}/${results.length} passed`);
process.exit(results.every(Boolean) ? 0 : 1);
