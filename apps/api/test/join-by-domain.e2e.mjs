// Joining an organisation without an invitation, with an address at a domain it has proved: who's offered it, the link sent to the address, who's refused,
// and that nobody who left comes back this way. An API of its own on :4042 with a stand-in DNS server, mail going to Mailpit, throwaway accounts and
// organisations.
//   node --env-file=../../.env test/join-by-domain.e2e.mjs        (from apps/api, with the dev stack running: it uses the watcher's dist)
import { spawn } from "node:child_process";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

import { createDb, schema } from "@codechatter/db";
import { and, eq, inArray, like } from "drizzle-orm";
import { Redis } from "ioredis";

import { startDns } from "./mock-idp.mjs";

const PORT = 4042;
const ORIGIN = "http://localhost:8080";
const API = `http://127.0.0.1:${PORT}/api`;
const MAILPIT = process.env.MAILPIT_URL ?? "http://localhost:8025";
let passed = 0;
let failed = 0;
const check = (name, ok, detail = "") => {
  if (ok) passed += 1;
  else failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || !detail ? "" : `\n        ${(typeof detail === "string" ? detail : JSON.stringify(detail)).slice(0, 500)}`}`);
};

const tag = `join-${randomBytes(4).toString("hex")}`;
const DOMAIN = `${tag}.example`;
const at = (name) => `${name}@${DOMAIN}`;
const dns = await startDns();
const child = spawn(process.execPath, ["--enable-source-maps", "--env-file-if-exists=../../.env", "dist/main.js"], {
  env: { ...process.env, API_PORT: String(PORT), LOG_LEVEL: "warn", NODE_ENV: "test", APP_URL: ORIGIN, SSO_DNS_SERVER: dns.address, SMTP_HOST: "localhost", SMTP_PORT: "1025", SMTP_USER: "", SMTP_PASS: "" },
  stdio: ["ignore", "ignore", "inherit"],
});
const { db, close } = createDb(process.env.DATABASE_URL, { max: 3, dataKey: process.env.DATA_KEY });
const redis = new Redis(process.env.VALKEY_URL);
const { auditEvents, member, orgLeft, orgSso, organization, roomMembers, rooms, scimUser, session, user } = schema;

const from = () => `203.0.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}`;
const HOUR = 3_600_000;
const made = [];
/** Someone signed in, with an account two days old unless it says otherwise. */
async function person(name, email, more = {}) {
  const id = randomUUID();
  const since = new Date(Date.now() - 48 * HOUR);
  await db.insert(user).values({ id, name, email, emailVerified: true, createdAt: since, updatedAt: since, ...more });
  made.push(id);
  const token = randomBytes(24).toString("hex");
  await db.insert(session).values({ id: randomUUID(), token, userId: id, expiresAt: new Date(Date.now() + 24 * HOUR), createdAt: new Date(), updatedAt: new Date() });
  const cookie = `cc.session_token=${encodeURIComponent(`${token}.${createHmac("sha256", process.env.BETTER_AUTH_SECRET).update(token).digest("base64")}`)}`;
  const call = async (method, path, body) => {
    const answer = await fetch(`${API}${path}`, { method, headers: { origin: ORIGIN, "x-forwarded-for": from(), cookie, ...(body && { "content-type": "application/json" }) }, body: body && JSON.stringify(body) });
    const text = await answer.text();
    return { status: answer.status, text, body: /^[[{]/.test(text) ? JSON.parse(text) : text };
  };
  return Object.assign(call, { id, email });
}
const offered = async (who) => (await who("GET", "/joinable-organisation")).body.org;
const role = async (who, org) => (await db.select({ role: member.role }).from(member).where(and(eq(member.organizationId, org), eq(member.userId, who.id))))[0]?.role ?? null;
const letters = async (to) => (await (await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`)).json()).messages ?? [];
/** The newest link sent to an address, once `count` have arrived. */
async function linkTo(to, count = 1) {
  for (let tries = 0; tries < 40; tries += 1) {
    const sent = await letters(to);
    if (sent.length >= count) {
      const mail = await (await fetch(`${MAILPIT}/api/v1/message/${sent[0].ID}`)).json();
      return { subject: mail.Subject, token: /join-organisation\?token=([\w-]+)/.exec(mail.Text)?.[1] ?? null };
    }
    await sleep(250);
  }
  return { subject: null, token: null };
}
const confirm = (who, token) => who("POST", "/joinable-organisation/confirm", { token });

try {
  for (let tries = 0; !(await fetch(`${API}/healthz`).then(() => true, () => false)); tries += 1) {
    if (child.exitCode !== null || tries > 240) throw new Error("The API didn't start.");
    await sleep(250);
  }
  const [newcomer, owner, admin, rival, asha, nadia, unproved, sub, outsider, lookalike] = await Promise.all([
    person("Willow", `${tag}-first@owners.example`),
    person("Olga", `${tag}-owner@owners.example`),
    person("Adil", `${tag}-admin@owners.example`),
    person("Rival", `${tag}-rival@rivals.example`),
    person("Asha", at("asha")),
    person("Nadia", at("nadia"), { createdAt: new Date() }),
    person("Uma", at("uma"), { emailVerified: false }),
    person("Sam", `sam@mail.${DOMAIN}`),
    person("Omar", `${tag}@elsewhere.example`),
    person("Lee", `lee@not${DOMAIN}`),
  ]);
  // Both requests of a first page, for an account that has no workspace yet.
  const first = await Promise.all(Array.from({ length: 6 }, () => newcomer("GET", "/me")));
  check("a first page's requests, all at once, find one personal workspace", first.every((one) => one.status === 200) && new Set(first.map((one) => one.body.personalOrgId)).size === 1, first.map((one) => one.status));
  const org = (await owner("POST", "/auth/organization/create", { name: `${tag} Ltd`, slug: tag })).body.id;
  const other = (await rival("POST", "/auth/organization/create", { name: `${tag} rival`, slug: `${tag}-rival` })).body.id;
  await db.insert(member).values({ id: randomUUID(), organizationId: org, userId: admin.id, role: "admin", createdAt: new Date() });
  const domains = `/orgs/${org}/sso/domains`;
  const open = (joinable) => owner("PUT", `${domains}/${DOMAIN}`, { joinable });

  // Turning it on.
  const added = await owner("POST", domains, { domain: DOMAIN });
  const { record } = added.body.domains[0];
  const early = await open(true);
  check("a domain nobody has proved can't be opened", early.status === 409 && (await offered(asha)) === null, early.text);
  dns.records[record.name] = [record.value];
  const proved = await owner("POST", `${domains}/${DOMAIN}/check`);
  check("proving a domain doesn't open it by itself", proved.status === 200 && proved.body.domains[0].joinable === false && (await offered(asha)) === null, proved.text);
  const closedAsk = await asha("POST", `/joinable-organisation/${org}`);
  check("while it's closed, asking is refused in the same words as for an organisation that isn't there", closedAsk.status === 403 && closedAsk.body.detail === (await asha("POST", `/joinable-organisation/${randomUUID()}`)).body.detail, closedAsk.text);
  const byAdmin = await admin("PUT", `${domains}/${DOMAIN}`, { joinable: true });
  const byRival = await rival("PUT", `${domains}/${DOMAIN}`, { joinable: true });
  check("only an owner can open it: not an admin, nor someone else's owner", byAdmin.status === 403 && byRival.status === 403 && (await rival("PUT", `/orgs/${other}/sso/domains/${DOMAIN}`, { joinable: true })).status === 404, [byAdmin.status, byRival.status]);
  const opened = await open(true);
  check("the owner opens it", opened.status === 200 && opened.body.domains[0].joinable === true, opened.text);

  // Who's offered it.
  const offer = await offered(asha);
  check("someone with an address there is offered it, by name", offer?.id === org && offer.name === `${tag} Ltd` && offer.domain === DOMAIN && Object.keys(offer).length === 3, offer);
  const others = await Promise.all([unproved, sub, outsider, lookalike, owner].map(offered));
  check("not someone who hasn't confirmed their address, nor at a domain under it, elsewhere, or that only ends like it, nor a member", others.every((one) => one === null), others);
  const refusals = await Promise.all([unproved, sub, outsider, lookalike].map((who) => who("POST", `/joinable-organisation/${org}`)));
  check("and they can't join by asking anyway", refusals.every((one) => one.status === 403), refusals.map((one) => one.status));
  check("signed out, there's nothing to see", (await fetch(`${API}/joinable-organisation`)).status === 401);

  // An account from before today: the address has to be theirs now.
  const asked = await asha("POST", `/joinable-organisation/${org}`);
  check("an older account isn't let in at once: a link goes to its address", asked.status === 200 && asked.body.joined === false && asked.body.sentTo === at("asha") && (await role(asha, org)) === null, asked.text);
  const mail = await linkTo(at("asha"));
  check("the email says which organisation, and has the link", mail.subject?.includes(`${tag} Ltd`) && mail.token?.length === 43, mail);
  const keys = await redis.keys("org:join:*");
  check("the link itself isn't kept anywhere", keys.length > 0 && !keys.some((key) => key.includes(mail.token)));
  const stolen = await confirm(nadia, mail.token);
  check("someone else signed in can't use it, and it still works after they try", stolen.status === 403 && (await role(nadia, org)) === null, stolen.text);
  const rubbish = await Promise.all([confirm(asha, "x"), confirm(asha, randomBytes(32).toString("base64url"))]);
  check("a link that's cut short or made up is refused", rubbish[0].status === 400 && rubbish[1].status === 410, rubbish.map((one) => one.text));
  const twice = await Promise.all([confirm(asha, mail.token), confirm(asha, mail.token)]);
  check("opening it makes them a member, once, even pressed twice", twice.some((one) => one.status === 200 && one.body.org.id === org) && (await role(asha, org)) === "member" && (await db.select().from(member).where(and(eq(member.organizationId, org), eq(member.userId, asha.id)))).length === 1, twice.map((one) => one.text));
  check("and they aren't offered it any more", (await offered(asha)) === null);
  check("the link doesn't work again", (await confirm(asha, mail.token)).status === 410);

  // An account made just now confirmed its address just now.
  const atOnce = await nadia("POST", `/joinable-organisation/${org}`);
  check("someone who signed up just now joins at once, with no second email", atOnce.body.joined === true && atOnce.body.sentTo === null && (await role(nadia, org)) === "member" && (await letters(at("nadia"))).length === 0, atOnce.text);
  const seen = await admin("GET", `/orgs/${org}/audit`);
  const log = await db.select().from(auditEvents).where(eq(auditEvents.orgId, org));
  check("the audit log has both, with the domain, and the owner's change", log.filter((one) => one.action === "org.member.join" && one.data.domain === DOMAIN).length === 2 && log.some((one) => one.data?.joinable === true) && !JSON.stringify(log).includes(mail.token), [seen.status, ...log.map((one) => one.action)]);

  // Leaving, and being removed.
  const roomId = randomBytes(3).toString("hex").toUpperCase();
  await db.insert(rooms).values({ id: roomId, name: "Theirs", orgId: org, createdBy: owner.id });
  await db.insert(roomMembers).values([{ roomId, userId: owner.id, role: "owner" }, { roomId, userId: nadia.id, role: "editor" }]);
  const removed = await owner("POST", "/auth/organization/remove-member", { memberIdOrEmail: at("nadia"), organizationId: org });
  const left = await asha("POST", "/auth/organization/leave", { organizationId: org });
  check("taking someone out, and someone leaving, still work", removed.status === 200 && left.status === 200 && (await db.select().from(orgLeft).where(eq(orgLeft.orgId, org))).length === 2, [removed.text, left.text]);
  const again = await Promise.all([nadia("POST", `/joinable-organisation/${org}`), asha("POST", `/joinable-organisation/${org}`)]);
  check("neither is offered it again, nor can come back by asking", (await offered(nadia)) === null && (await offered(asha)) === null && again.every((one) => one.status === 403) && (await role(nadia, org)) === null, again.map((one) => one.status));
  await owner("POST", "/auth/organization/invite-member", { email: at("nadia"), role: "admin", organizationId: org });
  const [invitation] = await db.select().from(schema.invitation).where(and(eq(schema.invitation.organizationId, org), eq(schema.invitation.email, at("nadia"))));
  const back = await nadia("POST", "/auth/organization/accept-invitation", { invitationId: invitation.id });
  check("an invitation still brings them back, as what they were invited as", back.status === 200 && (await role(nadia, org)) === "admin", back.text);

  // What changes between asking and opening the link.
  const [ravi, tara, vera, wen, lin] = await Promise.all(["ravi", "tara", "vera", "wen", "lin"].map((name) => person(name, at(name))));
  await ravi("POST", `/joinable-organisation/${org}`);
  const late = await linkTo(at("ravi"));
  await open(false);
  const shut = await confirm(ravi, late.token);
  check("a link sent before the owner closed it doesn't let anyone in", shut.status === 410 && (await role(ravi, org)) === null && (await offered(ravi)) === null, shut.text);
  await open(true);
  await vera("POST", `/joinable-organisation/${org}`);
  const moved = await linkTo(at("vera"));
  await db.update(user).set({ email: `${tag}-vera@elsewhere.example` }).where(eq(user.id, vera.id));
  check("nor one sent to an address the account no longer has", (await confirm(vera, moved.token)).status === 410 && (await role(vera, org)) === null);
  await owner("POST", "/auth/organization/invite-member", { email: at("tara"), role: "admin", organizationId: org });
  await tara("POST", `/joinable-organisation/${org}`);
  const invited = await confirm(tara, (await linkTo(at("tara"), 2)).token);
  check("someone who had an invitation waiting gets the role it gave", invited.status === 200 && (await role(tara, org)) === "admin", invited.text);

  // Single sign-on and the company's directory say who's in.
  await db.insert(orgSso).values({ orgId: org, name: "Example", issuer: "https://id.example.com", clientId: "abc", clientSecretSealed: "cc1:none", required: true, endpoints: {} });
  check("while everyone has to come in through single sign-on, that's the way in", (await offered(ravi)) === null && (await ravi("POST", `/joinable-organisation/${org}`)).status === 403);
  await db.update(orgSso).set({ required: false }).where(eq(orgSso.orgId, org));
  check("and it's offered beside it when it isn't asked for", (await offered(ravi))?.id === org);
  const known = randomUUID();
  await db.insert(scimUser).values({
    ...Object.fromEntries(["id", "connectionUserKey", "userNameKey", "workEmailValueIndex", "emailValueIndex", "externalIdKey", "orderKey"].map((name) => [name, `${known}-${name}`])),
    ...{ provisioningDomainId: org, connectionId: `scim-${org}`, userId: lin.id, userName: at("lin"), primaryEmail: at("lin"), displayName: "Lin", formattedName: "Lin", serializedEmails: "[]" },
    ...{ active: false, createdAt: new Date(), updatedAt: new Date() },
  });
  check("nobody the company's directory took out is offered it", (await offered(lin)) === null && (await lin("POST", `/joinable-organisation/${org}`)).status === 403);

  // The domain changes hands.
  const theirs = await rival("POST", `/orgs/${other}/sso/domains`, { domain: DOMAIN });
  const { record: newRecord } = theirs.body.domains[0];
  dns.records[newRecord.name] = [newRecord.value];
  await rival("POST", `/orgs/${other}/sso/domains/${DOMAIN}/check`);
  const mine = (await owner("GET", `/orgs/${org}/sso`)).body.domains[0];
  check("when a domain is proved by another organisation, it's closed until they open it", mine.verifiedAt === null && mine.joinable === false && (await offered(wen)) === null, mine);
  await rival("PUT", `/orgs/${other}/sso/domains/${DOMAIN}`, { joinable: true });
  check("and then it's theirs that people are offered", (await offered(wen))?.id === other);

  // How many emails one person can have sent.
  const answers = [];
  for (let i = 0; i < 6; i += 1) answers.push((await wen("POST", `/joinable-organisation/${other}`)).status);
  check("asking again and again stops after five in an hour", answers.join() === "200,200,200,200,200,429", answers);
} catch (error) {
  failed += 1;
  console.error(error);
} finally {
  await db.delete(organization).where(inArray(organization.slug, [tag, `${tag}-rival`]));
  const people = (await db.select({ id: user.id }).from(user).where(like(user.email, `%${tag}%`))).map((one) => one.id);
  const ids = [...new Set([...made, ...people])];
  await db.delete(auditEvents).where(inArray(auditEvents.actorId, ids));
  await db.delete(organization).where(inArray(organization.slug, ids.map((id) => `u-${id}`)));
  await db.delete(user).where(inArray(user.id, ids));
  child.kill();
  dns.close();
  redis.disconnect();
  await close();
}
console.log(`\n${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
