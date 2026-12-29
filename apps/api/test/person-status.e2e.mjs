// People's statuses over the API and the live connection: who sees one (the people in a room with you, wherever they
// are; not someone watching your public room, nor a candidate in your interview), choosing and clearing, an end that
// passes with nobody's page open, being away only when every tab and device is unused, and what's refused; and Do not
// disturb on a schedule: beginning by itself, a status chosen meanwhile, and nobody else given the schedule.
// Only accounts, organisations and rooms made here, and removed at the end.
//   node --env-file=../../.env test/person-status.e2e.mjs        (from apps/api, with the dev stack running)
import { randomBytes, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { setTimeout as sleep } from "node:timers/promises";

import { hashPassword } from "@codechatter/auth";
import { createDb, schema } from "@codechatter/db";
import { eq, inArray } from "drizzle-orm";

const { io } = createRequire(new URL("../../web/package.json", import.meta.url))("socket.io-client");
const BASE = process.env.APP_URL ?? "http://localhost:8080";
if (process.env.NODE_ENV === "production" || !["localhost", "127.0.0.1"].includes(new URL(BASE).hostname)) throw new Error("LocalDevelopmentOnly");
const database = createDb(process.env.DATABASE_URL, { max: 2 });
const { db } = database;
const { account, member, organization, roomMembers, rooms, user, userSettings, userStatus } = schema;
const stamp = `${Date.now().toString(36)}${randomBytes(2).toString("hex")}`;
const password = `Status-${randomBytes(18).toString("base64url")}!`;
const person = (label) => ({ id: randomUUID(), name: `${label} ${stamp}`, email: `status-${label}-${stamp}@codechatter.local` });
const [ana, ben, stranger, candidate, gone] = ["ana", "ben", "stranger", "candidate", "gone"].map(person);
const people = [ana, ben, stranger, candidate, gone];
const code = () => `Z${randomBytes(3).toString("hex").slice(0, 5).toUpperCase()}`;
const [shared, open, interview] = [code(), code(), code()];
const personal = (who) => `personal-${who.id}`;
const results = [];
const check = (name, ok, detail = "") => {
  results.push(Boolean(ok));
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || !detail ? "" : `  — ${String(detail).slice(0, 400)}`}`);
};
const sockets = [];
/** The same schedule, whatever order the database keeps a time's parts in. */
const same = (a, b) => JSON.stringify([a?.zone, a?.times?.map(({ days, from, to }) => [days, from, to])]) === JSON.stringify([b.zone, b.times.map(({ days, from, to }) => [days, from, to])]);

async function signIn(who) {
  const response = await fetch(`${BASE}/api/auth/sign-in/email`, { method: "POST", headers: { "content-type": "application/json", origin: BASE }, body: JSON.stringify({ email: who.email, password }) });
  if (!response.ok) throw new Error(`couldn't sign in: ${response.status}`);
  const cookie = response.headers.getSetCookie().map((each) => each.split(";")[0]).join("; ");
  const call = async (path, method = "GET", body) => {
    const reply = await fetch(`${BASE}/api/${path}`, { method, headers: { origin: BASE, cookie, ...(body && { "content-type": "application/json" }) }, ...(body && { body: JSON.stringify(body) }) });
    return { status: reply.status, body: await reply.json().catch(() => null) };
  };
  /** One of their tabs, and whose status it hears of. */
  const tab = async (room) => {
    const socket = io(BASE, { path: "/socket.io", transports: ["websocket"], extraHeaders: { cookie, origin: BASE }, reconnection: false, forceNew: true });
    sockets.push(socket);
    const heard = [];
    socket.on("status:changed", (event) => heard.push(event));
    await new Promise((resolve, reject) => (socket.once("connect", resolve), socket.once("connect_error", reject)));
    const joined = room ? await socket.timeout(8000).emitWithAck("room:join", room) : null;
    const next = async (test, ms = 8000) => {
      for (const until = Date.now() + ms; Date.now() < until; await sleep(50)) {
        const at = heard.findIndex(test);
        if (at >= 0) return heard.splice(0, at + 1).at(-1);
      }
      return null;
    };
    return { socket, heard, joined, next };
  };
  return { call, tab, list: async () => (await call("me/statuses")).body, set: (body) => call("me/status", "PUT", body) };
}
const of = (who, kind) => (event) => event.userId === who.id && (!kind || event.status.kind === kind);

try {
  const hash = await hashPassword(password);
  const at = { createdAt: new Date() };
  await db.insert(user).values(people.map((who) => ({ ...who, emailVerified: true })));
  await db.insert(account).values(people.map((who) => ({ id: randomUUID(), userId: who.id, accountId: who.id, providerId: "credential", password: hash })));
  await db.insert(organization).values(people.map((who) => ({ id: personal(who), name: `${who.name}'s`, slug: `u-${who.id}`, ...at })));
  await db.insert(member).values(people.map((who) => ({ id: randomUUID(), organizationId: personal(who), userId: who.id, role: "owner", ...at })));
  await db.insert(rooms).values([
    { id: shared, orgId: personal(ana), name: "Ours", createdBy: ana.id },
    { id: open, orgId: personal(ana), name: "Anyone's", createdBy: ana.id, visibility: "public" },
    { id: interview, orgId: personal(ana), name: "Interview", createdBy: ana.id, kind: "interview" },
  ]);
  await db.insert(roomMembers).values([
    ...[shared, open].map((roomId) => ({ roomId, userId: ana.id, role: "owner" })),
    { roomId: shared, userId: ben.id, role: "viewer" },
    { roomId: shared, userId: gone.id, role: "editor", status: "removed" },
    { roomId: interview, userId: ana.id, role: "interviewer" },
    { roomId: interview, userId: candidate.id, role: "candidate" },
  ]);
  const [a, b, s, c, g] = await Promise.all(people.map(signIn));
  // Ben is on no room's page; the stranger is watching Ana's public room.
  const [ta, tb, ts, tc, tg] = await Promise.all([a.tab(shared), b.tab(), s.tab(open), c.tab(interview), g.tab()]);
  check("a stranger can watch the public room", ts.joined?.ok === true, JSON.stringify(ts.joined));

  // ---- Choosing one, and who sees it ----
  const until = new Date(Date.now() + 3600_000).toISOString();
  const set = await a.set({ kind: "busy", message: "📞 In a meeting", until });
  check("a status is set", set.status === 200 && set.body.kind === "busy" && set.body.message === "📞 In a meeting" && set.body.until === until, JSON.stringify(set));
  const heard = await tb.next(of(ana));
  check("someone who shares a room hears at once, wherever they are", heard?.status.kind === "busy" && heard.status.message === "📞 In a meeting", JSON.stringify(heard));
  check("and so do your own other tabs", Boolean(await ta.next(of(ana, "busy"))));
  const seen = await b.list();
  check("it's there when they open the app", seen[ana.id]?.kind === "busy" && Object.keys(seen).sort().join() === [ana.id, ben.id].sort().join(), JSON.stringify(seen));
  const [forStranger, forCandidate, forGone] = await Promise.all([s.list(), c.list(), g.list()]);
  check("not for someone watching a public room", !forStranger[ana.id] && !ts.heard.length, JSON.stringify(forStranger));
  check("nor for a candidate", !forCandidate[ana.id] && !tc.heard.length, JSON.stringify(forCandidate));
  check("nor for someone who was removed", !forGone[ana.id] && !tg.heard.length, JSON.stringify(forGone));
  await c.set({ kind: "busy", message: "nervous" });
  check("and a candidate's isn't shown to who interviews them", !(await a.list())[candidate.id] && !(await ta.next(of(candidate), 1000)));

  // ---- What's refused ----
  const refused = await Promise.all([{ kind: "gone" }, { kind: "busy", message: "x".repeat(81) }, { kind: "busy", until: new Date(Date.now() - 1000).toISOString() }, { kind: "busy", userId: ben.id }, {}].map(a.set));
  check("a made-up kind, a long message, a time that's passed and someone else's id are refused", refused.every(({ status }) => status === 400), JSON.stringify(refused.map((r) => r.status)));
  check("and leave it as it was", (await b.list())[ana.id]?.message === "📞 In a meeting");

  // ---- Its end, with nobody's page open for it ----
  await db.update(userStatus).set({ until: new Date(Date.now() - 1000) }).where(eq(userStatus.userId, ana.id));
  check("once its time has passed it's gone, with nothing having to run", !(await b.list())[ana.id] && (await a.list())[ana.id].kind === "available");

  // ---- Two devices at once ----
  tb.heard.length = 0;
  await Promise.all([a.set({ kind: "away" }), a.set({ kind: "dnd" })]);
  await sleep(600);
  const kept = (await a.list())[ana.id].kind;
  check("two devices choosing at once end the same for everyone", tb.heard.filter(of(ana)).at(-1)?.status.kind === kept, `${kept}: ${JSON.stringify(tb.heard)}`);
  await a.set({ kind: "available" });
  check("Available with nothing to say is no status", !(await b.list())[ana.id] && (await db.select().from(userStatus).where(eq(userStatus.userId, ana.id))).length === 0);

  // ---- Away by itself ----
  await sleep(1800);
  tb.heard.length = 0;
  const phone = await a.tab();
  ta.socket.emit("status:idle", true);
  check("one unused tab doesn't make you away while another is used", !(await tb.next(of(ana), 2500)));
  phone.socket.emit("status:idle", true);
  check("every tab unused does", (await tb.next(of(ana)))?.status.idle === true && (await b.list())[ana.id]?.idle === true);
  await a.set({ kind: "dnd" });
  check("what you chose stays what it is", (await tb.next(of(ana, "dnd")))?.status.idle === true);
  await a.set({ kind: "available" });
  await tb.next(of(ana, "available"));
  phone.socket.emit("status:idle", false);
  check("using any of them brings you back", (await tb.next(of(ana)))?.status.idle === false && !(await b.list())[ana.id]);
  phone.socket.disconnect();
  check("closing the one in use leaves the unused one: away again", (await tb.next(of(ana)))?.status.idle === true);
  const fresh = await a.tab();
  check("opening the app is using it", (await tb.next(of(ana)))?.status.idle === false);
  fresh.socket.disconnect();
  await tb.next(of(ana));
  ta.socket.disconnect();
  check("with nothing open there's nothing to be away from", (await tb.next(of(ana)))?.status.idle === false && !(await b.list())[ana.id]);

  // ---- Do not disturb on a schedule ----
  const [day, minute] = [24 * 3600_000, 60_000];
  const clock = (at) => new Date(at).toISOString().slice(11, 16);
  const now = Date.now();
  // Quiet from an hour ago until two hours from now, every day, on a clock that reads UTC.
  const quietNow = { times: [{ days: [0, 1, 2, 3, 4, 5, 6], from: clock(now - 60 * minute), to: clock(now + 120 * minute) }], zone: "UTC" };
  const keep = (who, body) => who.call("me/quiet-hours", "PUT", body);
  check("there's no schedule to begin with", (await a.call("me/quiet-hours")).body?.hours === null);
  tb.heard.length = 0;
  const scheduled = await keep(a, quietNow);
  check("a schedule is kept, and read back as it was", scheduled.status === 200 && same((await a.call("me/quiet-hours")).body.hours, quietNow), JSON.stringify(scheduled));
  const told = (await tb.next(of(ana)))?.status;
  const quietEnds = told?.quiet && Date.parse(told.quiet.until);
  check("whoever shares a room hears when it's quiet, and until when", Boolean(told?.quiet) && Date.parse(told.quiet.from) <= now && Math.abs(quietEnds - (now + 120 * minute)) < 2 * minute && told.kind === "available", JSON.stringify(told));
  const bensList = await b.list();
  check("and finds it on opening the app, without the schedule itself", Boolean(bensList[ana.id]?.quiet) && !/times|zone|since|days/.test(JSON.stringify(bensList)), JSON.stringify(bensList));
  check("a schedule is nobody else's to read or set", (await keep(b, { ...quietNow, userId: ana.id })).status === 400 && (await b.call("me/quiet-hours")).body.hours === null && !(await c.list())[ana.id] && !(await s.list())[ana.id]);

  await a.set({ kind: "available" });
  const reachable = (await tb.next(of(ana)))?.status;
  check("choosing Available meanwhile holds until the quiet is over, and the next one is tomorrow's", reachable?.kind === "available" && Math.abs(Date.parse(reachable.quiet.from) - (now + day - 60 * minute)) < 2 * minute, JSON.stringify(reachable));
  const halfHour = new Date(now + 30 * minute).toISOString();
  await a.set({ kind: "busy", message: "One more thing", until: halfHour });
  check("and one with an end, until then", (await tb.next(of(ana, "busy")))?.status.quiet?.from === halfHour);
  await db.update(userStatus).set({ until: new Date(now - minute) }).where(eq(userStatus.userId, ana.id));
  const after = (await b.list())[ana.id];
  check("after which it's quiet again, with nothing having to run", after?.kind === "available" && Date.parse(after.quiet.from) <= Date.now(), JSON.stringify(after));

  // One chosen before the quiet began doesn't stand in its way.
  await db.update(userStatus).set({ kind: "busy", until: null, updatedAt: new Date(now - 90 * minute) }).where(eq(userStatus.userId, ana.id));
  check("a status chosen before the quiet began gives way to it", Date.parse((await b.list())[ana.id].quiet.from) <= now);

  const wrong = await Promise.all([
    { times: [{ days: [], from: "22:00", to: "08:00" }], zone: "UTC" },
    { times: [{ days: [1], from: "22:00", to: "25:00" }], zone: "UTC" },
    { times: [{ days: [1], from: "22:00", to: "22:00" }], zone: "UTC" },
    { times: quietNow.times, zone: "Nowhere/Land" },
    { times: [{ days: [0, 1, 2, 3, 4, 5, 6], from: "00:00", to: "00:00" }], zone: "UTC" },
    { zone: "UTC" },
  ].map((body) => keep(a, body)));
  check("no days, times that aren't, a made-up zone and the whole week are refused, and nothing changes", wrong.every(({ status }) => status === 400) && same((await a.call("me/quiet-hours")).body.hours, quietNow), JSON.stringify(wrong.map((r) => r.status)));
  check("it isn't taken for saved editor settings", (await a.call("me/settings")).body?.settings === null);
  check("it's in their own export", JSON.stringify((await a.call("me/export")).body ?? {}).includes('"quietHours":{'));

  tb.heard.length = 0;
  await keep(a, { times: [], zone: "UTC" });
  check("no times turns it off, for everyone at once", (await tb.next(of(ana)))?.status.quiet === null && (await a.call("me/quiet-hours")).body.hours === null && (await db.select().from(userSettings).where(eq(userSettings.userId, ana.id)))[0].quietHours === null);
} catch (error) {
  check("flowCompletes", false, error instanceof Error ? error.stack : String(error));
} finally {
  for (const socket of sockets) socket.disconnect();
  await db.delete(organization).where(inArray(organization.id, people.map(personal)));
  await db.delete(user).where(inArray(user.id, people.map((who) => who.id)));
  check("nothing of this test is left", (await db.select().from(userStatus).where(inArray(userStatus.userId, people.map((who) => who.id)))).length === 0);
  await database.close();
}
console.log(`\n${results.filter(Boolean).length}/${results.length} passed`);
process.exit(results.every(Boolean) ? 0 : 1);
