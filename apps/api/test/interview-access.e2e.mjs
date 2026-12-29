// Who keeps their hands on interviews: the results after leaving the organisation, a candidate opening the link as the interview ends, and how much mail
// invitations can send. On its own API, with mail to Mailpit and no runner; only accounts, an organisation and rooms made here, removed at the end.
//   node --env-file=../../.env test/interview-access.e2e.mjs        (from apps/api, with the dev stack running: it uses the watcher's dist)
import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

import { hashPassword } from "@codechatter/auth";
import { createDb, schema } from "@codechatter/db";
import { and, eq, inArray, like } from "drizzle-orm";
import { Redis } from "ioredis";

const PORT = 4060;
const API = `http://127.0.0.1:${PORT}/api`;
const ORIGIN = "http://localhost:8080";
const DAY = 86_400_000;
if (process.env.NODE_ENV === "production") throw new Error("LocalDevelopmentOnly");
const { db, close } = createDb(process.env.DATABASE_URL, { max: 4 });
const redis = new Redis(process.env.VALKEY_URL ?? process.env.REDIS_URL ?? "redis://127.0.0.1:6379", { lazyConnect: true });
const { account, interviewBatches, interviews, invitation, member, organization, roomMembers, rooms, user } = schema;
const stamp = `${Date.now().toString(36)}${randomBytes(2).toString("hex")}`;
const password = `Data-${randomBytes(18).toString("base64url")}!`;
const person = (label, domain = "codechatter.local") => ({ id: randomUUID(), name: `${label} ${stamp}`, email: `interview-${label}-${stamp}@${domain}` });
const [boss, leaver, candidate] = ["boss", "leaver", "candidate"].map((label) => person(label));
const guest = person("guest", "guest.codechatter.local");
const people = [boss, leaver, candidate, guest];
const orgId = `interview-${stamp}`;
const results = [];
const check = (name, ok, detail = "") => {
  results.push(Boolean(ok));
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || !detail ? "" : `  — ${String(detail).slice(0, 400)}`}`);
};

const api = spawn(process.execPath, ["--enable-source-maps", "--env-file-if-exists=../../.env", "dist/main.js"], {
  env: { ...process.env, API_PORT: String(PORT), LOG_LEVEL: "silent", NODE_ENV: "test", APP_URL: ORIGIN, SMTP_HOST: "localhost", SMTP_PORT: "1025", SMTP_USER: "", SMTP_PASS: "", RUNNER_URL: "http://127.0.0.1:9" },
  stdio: ["ignore", "ignore", "inherit"],
});
async function signIn(who) {
  const response = await fetch(`${API}/auth/sign-in/email`, { method: "POST", headers: { "content-type": "application/json", origin: ORIGIN }, body: JSON.stringify({ email: who.email, password }) });
  if (!response.ok) throw new Error(`couldn't sign in: ${response.status}`);
  const cookie = response.headers.getSetCookie().map((each) => each.split(";")[0]).join("; ");
  return async (path, method = "GET", body) => {
    const reply = await fetch(`${API}/${path}`, { method, headers: { origin: ORIGIN, cookie, ...(body && { "content-type": "application/json" }) }, ...(body && { body: JSON.stringify(body) }) });
    const text = await reply.text();
    return { status: reply.status, text, body: /^[[{]/.test(text) ? JSON.parse(text) : null };
  };
}
const inRoom = async (roomId, who) => (await db.select({ role: roomMembers.role }).from(roomMembers).where(and(eq(roomMembers.roomId, roomId), eq(roomMembers.userId, who.id))))[0]?.role;
/** What's been counted of someone's invitations today: as if they'd sent this many already. */
const sentToday = (who, count) => redis.set(`mail:invitations:${who.id}:${Math.floor(Date.now() / DAY)}`, String(count), "PX", 2 * DAY);

try {
  await redis.connect();
  for (let tries = 0; !(await fetch(`${API}/healthz`).then(() => true, () => false)); tries += 1) {
    if (api.exitCode !== null || tries > 160) throw new Error("The API didn't start.");
    await sleep(250);
  }
  const hash = await hashPassword(password);
  const long = { createdAt: new Date(Date.now() - 9 * DAY) };
  await db.insert(user).values(people.map((who) => ({ ...who, emailVerified: true })));
  await db.insert(account).values(people.map((who) => ({ id: randomUUID(), userId: who.id, accountId: who.id, providerId: "credential", password: hash })));
  await db.insert(organization).values([...people.map((who) => ({ id: `personal-${who.id}`, name: `${who.name}'s`, slug: `u-${who.id}`, ...long })), { id: orgId, name: `Company ${stamp}`, slug: orgId, ...long }]);
  await db.insert(member).values([
    ...people.map((who) => ({ id: randomUUID(), organizationId: `personal-${who.id}`, userId: who.id, role: "owner", ...long })),
    { id: randomUUID(), organizationId: orgId, userId: boss.id, role: "owner", ...long },
    { id: randomUUID(), organizationId: orgId, userId: leaver.id, role: "member", ...long },
  ]);
  const [asBoss, asLeaver, asCandidate, asGuest] = [await signIn(boss), await signIn(leaver), await signIn(candidate), await signIn(guest)];

  // Someone who has left the organisation.
  await asLeaver("auth/organization/set-active", "POST", { organizationId: orgId });
  const batch = (await asLeaver("interview-batches", "POST", { mode: "interview", title: "Autumn", durationMinutes: 30, candidates: [{ name: "Ana Ruiz", email: "ana@example.com" }, { name: "Ben Cole" }] })).body;
  check("a member schedules candidates for the organisation", batch?.links.length === 2 && (await asLeaver(`interview-batches/${batch.id}`)).body?.rows.length === 2);
  const membership = (await db.select().from(member).where(and(eq(member.organizationId, orgId), eq(member.userId, leaver.id))))[0];
  await asBoss("auth/organization/remove-member", "POST", { memberIdOrEmail: membership.id, organizationId: orgId });
  const kept = await asLeaver(`interview-batches/${batch.id}`);
  check("once they've left it, its candidates' results aren't theirs to read", kept.status === 403 && !kept.text.includes("ana@example.com"), kept.text);
  const deleted = await asLeaver(`interview-batches/${batch.id}`, "DELETE");
  check("or to delete", deleted.status === 403 && (await db.select().from(interviews).where(eq(interviews.batchId, batch.id))).length === 2, deleted.status);
  check("the organisation's owner still sees them", (await asBoss(`interview-batches/${batch.id}`)).body?.rows?.length === 2);

  // The link opened again and again while the interview is being finished.
  await asBoss("auth/organization/set-active", "POST", { organizationId: orgId });
  const sitting = (await asBoss("interviews", "POST", { candidateName: "Ana Ruiz", durationMinutes: 30 })).body;
  const claim = () => asCandidate(`interview-invites/${sitting.candidateToken}/claim`, "POST", {});
  await claim();
  await asBoss(`interviews/${sitting.id}/start`, "POST", {});
  check("the candidate is in while it runs", (await claim()).body?.waiting === false && (await inRoom(sitting.roomId, candidate)) === "candidate");
  const after = [];
  for (let round = 0; round < 30; round += 1) {
    await db.update(interviews).set({ status: "live", finishedAt: null, endsAt: new Date(Date.now() + 1800_000) }).where(eq(interviews.id, sitting.id));
    await db.update(roomMembers).set({ role: "candidate" }).where(and(eq(roomMembers.roomId, sitting.roomId), eq(roomMembers.userId, candidate.id)));
    await Promise.all([
      ...Array.from({ length: 16 }, (_, index) => sleep(index).then(claim)),
      sleep(round % 12).then(() => asBoss(`interviews/${sitting.id}/finish`, "POST", {})),
    ]);
    after.push(await inRoom(sitting.roomId, candidate));
  }
  check("once it's finished they only look on, whenever they opened their link", after.every((role) => role === "viewer"), `${after.filter((role) => role !== "viewer").length} of ${after.length} times they kept the candidate's rights`);
  check("and the link is over", (await claim()).status === 410);

  // Mail to whatever address someone types.
  const invite = (as, name, sendEmail = true) => as("interviews", "POST", { candidateName: name, durationMinutes: 30, sendEmail, ...(sendEmail && { candidateEmail: `${name}-${stamp}@example.com` }) });
  const byGuest = await invite(asGuest, "stranger");
  check("a guest of the demo can't have the server write to someone", byGuest.status === 403, byGuest.text);
  check("but can schedule, and pass the link on themselves", (await invite(asGuest, "friend", false)).status === 201);
  const guestOrg = (await asGuest("auth/organization/create", "POST", { name: `Guests ${stamp}`, slug: `guests-${stamp}` })).body?.id;
  const fromGuest = await asGuest("auth/organization/invite-member", "POST", { email: `stranger-${stamp}@example.com`, role: "member", organizationId: guestOrg });
  check("nor through an organisation's invitation", fromGuest.status === 403 && !(await db.select().from(invitation).where(eq(invitation.organizationId, guestOrg))).length, fromGuest.text);
  await sentToday(boss, 998);
  const last = await invite(asBoss, "last");
  check("invitations are sent until there have been a thousand in a day", last.body?.emailed === true, last.text);
  const joining = (email, resend = false) => asBoss("auth/organization/invite-member", "POST", { email, role: "member", organizationId: orgId, resend });
  const joined = await joining(`new-${stamp}@example.com`);
  check("an organisation's count with them", joined.status === 200, joined.text);
  const over = await invite(asBoss, "over");
  check("past that an interview is still made, with a link to pass on, and nothing is sent", over.status === 201 && over.body.emailed === false && over.body.candidateToken.length > 20, over.text);
  const [another, again] = [await joining(`another-${stamp}@example.com`), await joining(`new-${stamp}@example.com`, true)];
  check("and an organisation's invitation says why it wasn't, sent again or new", another.status === 429 && again.status === 429 && /tomorrow/.test(another.text), `${another.status} ${again.status} ${another.text}`);
} finally {
  const orgs = await db.select({ id: organization.id }).from(organization).where(like(organization.slug, `%${stamp}%`));
  const ids = [orgId, ...orgs.map((org) => org.id), ...people.map((who) => `personal-${who.id}`)];
  const made = await db.select({ id: rooms.id }).from(rooms).where(inArray(rooms.orgId, ids));
  if (made.length) await db.delete(rooms).where(inArray(rooms.id, made.map((room) => room.id)));
  await db.delete(interviewBatches).where(inArray(interviewBatches.orgId, ids));
  await db.delete(organization).where(inArray(organization.id, ids));
  await db.delete(user).where(inArray(user.id, people.map((who) => who.id)));
  await Promise.all(people.map((who) => redis.del(`mail:invitations:${who.id}:${Math.floor(Date.now() / DAY)}`)));
  if (api.exitCode === null) await new Promise((resolve) => (api.once("exit", resolve), api.kill()));
  redis.disconnect();
  await close();
}
const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} passed`);
process.exitCode = passed === results.length ? 0 : 1;
