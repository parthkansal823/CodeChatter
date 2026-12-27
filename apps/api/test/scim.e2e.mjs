// A company's directory adding and taking out its people (SCIM), with the requests Okta and Entra ID send: connecting it and who may, whose accounts it
// reaches, what leaving closes, groups as admins, single sign-on afterwards, and what's kept. An API of its own on :4039, and throwaway accounts and
// organisations.
//   node --env-file=../../.env test/scim.e2e.mjs        (from apps/api, with the dev stack running: it uses the watcher's dist)
import { spawn } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

import { hashPassword } from "@codechatter/auth";
import { createDb, schema } from "@codechatter/db";
import { and, eq, inArray, like } from "drizzle-orm";

import { startDns, startIdp } from "./mock-idp.mjs";

const PORT = 4039;
const ORIGIN = "http://localhost:8080";
const API = `http://127.0.0.1:${PORT}/api`;
const MAIL = "http://127.0.0.1:8025/api/v1";
const PASSWORD = "a-long-password-1";
let passed = 0;
let failed = 0;
const check = (name, ok, detail = "") => {
  if (ok) passed += 1;
  else failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || !detail ? "" : `\n        ${(typeof detail === "string" ? detail : JSON.stringify(detail)).slice(0, 500)}`}`);
};

const tag = `scim-${randomBytes(4).toString("hex")}`;
const DOMAIN = `${tag}.example`;
const at = (name) => `${name}@${DOMAIN}`;
const idp = await startIdp();
const dns = await startDns();
const child = spawn(process.execPath, ["--enable-source-maps", "--env-file-if-exists=../../.env", "dist/main.js"], {
  env: { ...process.env, API_PORT: String(PORT), LOG_LEVEL: "warn", NODE_ENV: "test", APP_URL: ORIGIN, SSO_PRIVATE_HOSTS: idp.host, SSO_DNS_SERVER: dns.address, SMTP_HOST: "localhost", SMTP_PORT: "1025", SMTP_USER: "", SMTP_PASS: "" },
  stdio: ["ignore", "ignore", "inherit"],
});
const { db, close } = createDb(process.env.DATABASE_URL, { max: 3, dataKey: process.env.DATA_KEY });
const { account, auditEvents, invitation, member, organization, orgScim, orgSso, orgSsoDomains, roomMembers, rooms, scimConnectionBinding, scimGroup, scimIdentityTombstone, scimSubject, scimUser, session, user } = schema;

/** Everyone comes from an address of their own, so the limits for an address don't count them together. */
const from = () => `203.0.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}`;
const jar = (held = "") => {
  const kept = new Map(held.split("; ").filter(Boolean).map((one) => [one.slice(0, one.indexOf("=")), one]));
  return {
    take: (answer) => {
      for (const set of answer.headers.getSetCookie()) {
        const one = set.split(";")[0];
        if (/max-age=0/i.test(set)) kept.delete(one.slice(0, one.indexOf("=")));
        else kept.set(one.slice(0, one.indexOf("=")), one);
      }
    },
    get text() { return [...kept.values()].join("; "); },
  };
};
const call = async (cookies, method, path, body, headers = {}) => {
  const answer = await fetch(path.startsWith("http") ? path : `${API}${path}`, { method, redirect: "manual", headers: { origin: ORIGIN, "x-forwarded-for": from(), cookie: cookies.text, ...(body && { "content-type": "application/json" }), ...headers }, body: body && JSON.stringify(body) });
  cookies.take(answer);
  const text = await answer.text();
  return { status: answer.status, text, location: answer.headers.get("location"), body: /^[[{]/.test(text) ? JSON.parse(text) : text, set: answer.headers.getSetCookie() };
};
const visitor = (cookies = jar()) => Object.assign((method, path, body, headers) => call(cookies, method, path, body, headers), { cookies });

const made = [];
/** An account as if it had signed up: confirmed, with a password. */
async function person(name, email, more = {}) {
  const id = randomUUID();
  await db.insert(user).values({ id, name, email, emailVerified: true, createdAt: new Date(), updatedAt: new Date(), ...more });
  await db.insert(account).values({ id: randomUUID(), accountId: id, providerId: "credential", userId: id, password: await hashPassword(PASSWORD), createdAt: new Date(), updatedAt: new Date() });
  made.push(id);
  return id;
}
const signIn = async (email, password = PASSWORD) => {
  const who = visitor();
  const answer = await who("POST", "/auth/sign-in/email", { email, password });
  return Object.assign(who, { answer });
};
const tokenOf = (who) => decodeURIComponent(/session_token=([^;.]+)/.exec(who.cookies.text)[1]);
const me = async (who) => (await who("GET", "/me")).body?.user ?? null;

/** The whole way round: our page, the provider, and back. `who` is anyone's browser, signed in or not. */
async function through(providerId, sub, who = visitor()) {
  idp.next = sub;
  const start = await who("POST", "/auth/sign-in/sso", { providerId, callbackURL: "/dashboard", errorCallbackURL: "/sign-in" });
  if (start.status !== 200) return { who, start, error: `start ${start.status}` };
  const there = await fetch(start.body.url, { redirect: "manual" });
  const back = there.headers.get("location");
  const answer = await who("GET", back.replace(`${ORIGIN}/api`, API));
  const to = new URL(answer.location ?? "/nowhere", ORIGIN);
  return { who, start, back, answer, to, error: to.searchParams.get("error"), why: to.searchParams.get("error_description") };
}

const CORE = "urn:ietf:params:scim:schemas:core:2.0";
const ENTERPRISE = "urn:ietf:params:scim:schemas:extension:enterprise:2.0:User";
const PATCH = "urn:ietf:params:scim:api:messages:2.0:PatchOp";
/** The directory, with its token. */
const directory = (token) => async (method, path, body, headers = {}) => {
  const answer = await fetch(`${API}/scim/v2${path}`, {
    method,
    headers: { "x-forwarded-for": from(), ...(token && { authorization: `Bearer ${token}` }), ...(body !== undefined && { "content-type": "application/scim+json" }), ...headers },
    ...(body !== undefined && { body: typeof body === "string" ? body : JSON.stringify(body) }),
  });
  const text = await answer.text();
  return { status: answer.status, text, type: answer.headers.get("content-type"), body: text.startsWith("{") ? JSON.parse(text) : null, headers: answer.headers };
};
/** Someone, as Okta writes them, with much we don't ask for. */
const okta = (name, email, more = {}) => ({
  schemas: [`${CORE}:User`, ENTERPRISE],
  userName: email,
  name: { givenName: name, familyName: "Okta" },
  emails: [{ primary: true, value: email, type: "work" }],
  displayName: `${name} Okta`,
  locale: "en-US",
  externalId: `ext-${email}`,
  password: "Hunter2-from-the-directory",
  phoneNumbers: [{ value: "+1 555 0100", type: "home" }],
  [ENTERPRISE]: { department: "Secret Projects", manager: { value: "42" } },
  groups: [],
  active: true,
  ...more,
});
/** A change, as Entra writes it. */
const entra = (...Operations) => ({ schemas: [PATCH], Operations });
const whoIs = async (email) => (await db.select().from(user).where(eq(user.email, email)))[0];
const roleOf = async (org, id) => (await db.select({ role: member.role }).from(member).where(and(eq(member.organizationId, org), eq(member.userId, id))))[0]?.role ?? null;
const placeIn = async (room, id) => (await db.select({ role: roomMembers.role, status: roomMembers.status }).from(roomMembers).where(and(eq(roomMembers.roomId, room), eq(roomMembers.userId, id))))[0];

try {
  for (let tries = 0; !(await fetch(`${API}/healthz`).then(() => true, () => false)); tries += 1) {
    if (child.exitCode !== null || tries > 240) throw new Error("The API didn't start.");
    await sleep(250);
  }
  const [ownerId, adminId, asha, kit, bossId] = await Promise.all([
    person("Olga", `${tag}-owner@owners.example`), person("Adil", at("adil")), person("Asha Own Name", at("asha")), person("Kit", at("kit"), { twoFactorEnabled: true }), person("Bo", at("boss")),
  ]);
  const rootId = await person("Root", at("root"), { role: "admin" });
  const squatter = await person("Squatter", at("ravi"), { emailVerified: false });
  await person("Rita", `${tag}-rival@rivals.example`);
  const [owner, admin, rival] = await Promise.all([signIn(`${tag}-owner@owners.example`), signIn(at("adil")), signIn(`${tag}-rival@rivals.example`)]);
  const org = (await owner("POST", "/auth/organization/create", { name: `${tag} Ltd`, slug: tag })).body.id;
  const other = (await rival("POST", "/auth/organization/create", { name: `${tag} rival`, slug: `${tag}-rival` })).body.id;
  await db.insert(member).values([{ id: randomUUID(), organizationId: org, userId: adminId, role: "admin", createdAt: new Date() }]);
  const room = `Z${randomBytes(3).toString("hex").slice(0, 5).toUpperCase()}`;
  await db.insert(rooms).values({ id: room, orgId: org, name: "Plans", createdBy: ownerId });
  await db.insert(roomMembers).values([{ roomId: room, userId: ownerId, role: "owner" }, { roomId: room, userId: asha, role: "editor" }]);
  const settings = `/orgs/${org}/scim`;

  // Connecting it.
  const early = await owner("POST", `${settings}/token`);
  check("it can't be connected before a domain is proved", early.status === 409 && (await owner("GET", settings)).body.token === null, early.text);
  await db.insert(orgSsoDomains).values([{ orgId: org, domain: DOMAIN, token: "t", verifiedAt: new Date() }, { orgId: org, domain: `waiting-${DOMAIN}`, token: "t" }, { orgId: other, domain: `rival-${DOMAIN}`, token: "t", verifiedAt: new Date() }]);
  const tries = await Promise.all([admin("GET", settings), admin("POST", `${settings}/token`), admin("PUT", `${settings}/admins`, { groupId: null }), admin("DELETE", settings), rival("GET", settings)]);
  check("only the organisation's owners can see or change it, not its admins", tries.every((one) => one.status === 403), tries.map((one) => one.status));
  const first = await owner("POST", `${settings}/token`);
  const second = await owner("POST", `${settings}/token`);
  const { token } = second.body;
  const view = (await owner("GET", settings)).body;
  check("a token is shown once, and told by its end after that", second.status === 200 && /^ccscim_[\w-]{43}$/.test(token) && !JSON.stringify(view).includes(token) && view.token.end === token.slice(-4) && view.address === `${ORIGIN}/api/scim/v2`, view);
  const [kept] = await db.select().from(orgScim).where(eq(orgScim.orgId, org));
  check("only its hash is kept", kept.tokenHash === createHash("sha256").update(token).digest("hex") && !JSON.stringify(kept).includes(token));
  const [okay, old, wrong, none] = await Promise.all([directory(token), directory(first.body.token), directory(`ccscim_${"x".repeat(43)}`), directory(null)].map((ask) => ask("GET", "/Users")));
  check("the new one works, and the one it replaced, a wrong one and none don't", okay.status === 200 && [old, wrong, none].every((one) => one.status === 401 && one.body.status === "401" && one.headers.get("www-authenticate")), [okay, old, wrong, none].map((one) => one.status));
  const same = from();
  const guesses = await Promise.all(Array.from({ length: 34 }, () => directory("ccscim_guess")("GET", "/Users", undefined, { "x-forwarded-for": same })));
  check("guessing at tokens is held back", guesses.filter((one) => one.status === 429).length >= 4 && guesses.every((one) => [401, 429].includes(one.status)));
  const cookie = await owner("GET", "/scim/v2/Users");
  check("being signed in as an owner doesn't stand in for the token", cookie.status === 401);
  const ask = directory(token);

  // What it says about itself, and what else is behind it.
  const about = await Promise.all(["/ServiceProviderConfig", "/Schemas", "/ResourceTypes", `/Schemas/${CORE}:User`].map((path) => ask("GET", path)));
  check("it describes itself to the directory", about.every((one) => one.status === 200 && one.type.startsWith("application/scim+json")) && about[0].body.patch.supported === true, about.map((one) => one.status));
  const others = await Promise.all([["POST", "/../sign-in/email"], ["GET", "/get-session"], ["POST", "/organization/create"], ["GET", "/Users/a/b"], ["GET", "/%2e%2e/get-session"], ["GET", "/Bulk"]].map(([method, path]) => ask(method, path, method === "POST" ? {} : undefined)));
  check("and nothing else is reached through it", others.every((one) => [404, 401].includes(one.status)), others.map((one) => `${one.status} ${one.text.slice(0, 60)}`));
  const outer = await fetch(`${API}/sign-in/email`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  check("nor is its own copy of the sign-in library", outer.status === 401 || outer.status === 404, outer.status);

  // Someone new, as Okta does it: looks first, then adds.
  const looked = await ask("GET", `/Users?filter=${encodeURIComponent(`userName eq "${at("nina")}"`)}&startIndex=1&count=100`);
  const nina = await ask("POST", "/Users", okta("Nina", at("nina")));
  const ninaHere = await whoIs(at("nina"));
  check("someone new is looked for, then added", looked.body?.totalResults === 0 && nina.status === 201 && nina.body.active === true && nina.headers.get("location") === `${ORIGIN}/api/scim/v2/Users/${nina.body.id}`, nina.text);
  check("they have a confirmed account with their name, and are a member", ninaHere?.emailVerified === true && ninaHere.name === "Nina Okta" && (await roleOf(org, ninaHere.id)) === "member", ninaHere);
  check("and a workspace of their own", (await db.select().from(organization).where(eq(organization.slug, `u-${ninaHere.id}`))).length === 1);
  const [stored] = await db.select().from(scimUser).where(eq(scimUser.id, nina.body.id));
  check("their password, phone number and department aren't kept anywhere", !/Hunter2|555 0100|Secret Projects|manager/.test(JSON.stringify([stored, nina.body])) && (await db.select().from(account).where(eq(account.userId, ninaHere.id))).length === 0, stored);
  check("the directory finds them again by name, address and its own ID", (await Promise.all([`userName eq "${at("NINA")}"`, `emails.value eq "${at("nina")}"`, `externalId eq "ext-${at("nina")}"`].map((filter) => ask("GET", `/Users?filter=${encodeURIComponent(filter)}`)))).every((one) => one.body?.Resources?.[0]?.id === nina.body.id));
  const { emails: _, ...bare } = okta("Una", at("una"));
  check("someone sent without a separate address is known by their user name", (await ask("POST", "/Users", bare)).status === 201 && (await roleOf(org, (await whoIs(at("una")))?.id ?? "")) === "member");
  check("Entra ID's marker on the address is let through", (await ask("GET", `/Users?aadOptscim062020&filter=${encodeURIComponent(`userName eq "${at("nina")}"`)}`)).body?.totalResults === 1);
  check("adding them twice is refused", (await ask("POST", "/Users", okta("Nina", at("nina")))).status === 409);
  // More than the API has database connections.
  const crowd = await Promise.all(Array.from({ length: 30 }, (_, n) => ask("POST", "/Users", okta(`Crowd${n}`, at(`crowd${n}`)))));
  check("many at once are all added", crowd.every((one) => one.status === 201), crowd.filter((one) => one.status !== 201).map((one) => one.text));
  const flip = await Promise.all(crowd.map((one, n) => ask("PATCH", `/Users/${one.body.id}`, entra({ op: "Replace", path: "active", value: n % 2 === 0 }))));
  check("and changed", flip.every((one, n) => one.body?.active === (n % 2 === 0)) && (await db.select({ email: user.email }).from(member).innerJoin(user, eq(user.id, member.userId)).where(and(eq(member.organizationId, org), like(user.email, "crowd%")))).length === 15);
  const flood = await Promise.all(Array.from({ length: 130 }, () => ask("PATCH", `/Users/${crowd[0].body.id}`, entra({ op: "Replace", path: "active", value: true }))));
  check("far too many at once are told to come back", flood.every((one) => [200, 429].includes(one.status)) && flood.some((one) => one.status === 429 && one.headers.get("retry-after")), flood.map((one) => one.status));

  // Whose addresses it may speak for.
  const elsewhere = await Promise.all([at("x").replace(DOMAIN, "elsewhere.example"), `x@sub.${DOMAIN}`, `x@waiting-${DOMAIN}`, `x@rival-${DOMAIN}`, "no-address"].map((email) => ask("POST", "/Users", okta("X", email))));
  check("only an address at a domain the organisation proved can be added", elsewhere.every((one) => [400, 409].includes(one.status)) && !(await whoIs(`x@waiting-${DOMAIN}`)), elsewhere.map((one) => one.text));
  const refusedView = (await owner("GET", settings)).body.refused;
  check("the owners see what was refused, and why", /proved/.test(refusedView?.why ?? ""), refusedView);
  const rivalToken = (await rival("POST", `/orgs/${other}/scim/token`)).body.token;
  const rivals = directory(rivalToken);
  const reach = await Promise.all([rivals("GET", `/Users/${nina.body.id}`), rivals("PATCH", `/Users/${nina.body.id}`, entra({ op: "Replace", path: "active", value: false })), rivals("DELETE", `/Users/${nina.body.id}`), rivals("POST", "/Users", okta("Nina", at("nina")))]);
  check("another organisation's directory can't see, change, remove or add them", reach.slice(0, 3).every((one) => one.status === 404) && reach[3].status === 409 && (await roleOf(org, ninaHere.id)) === "member" && (await rivals("GET", "/Users")).body.totalResults === 0, reach.map((one) => one.status));

  // People who were here before.
  const ashaIn = await signIn(at("asha"));
  const before = await ashaIn("GET", `/rooms/${room}`);
  const ashaThere = await ask("POST", "/Users", okta("Asha", at("asha")));
  check("someone with an account keeps it, their name and their password", ashaThere.status === 201 && (await roleOf(org, asha)) === "member" && (await whoIs(at("asha"))).name === "Asha Own Name" && (await signIn(at("asha"))).answer.status === 200, ashaThere.text);
  const told = async (email) => (await (await fetch(`${MAIL}/search?query=${encodeURIComponent(`to:"${email}"`)}`)).json()).messages ?? [];
  let letters = [];
  for (let n = 0; n < 40 && !letters.length; n += 1) { letters = await told(at("asha")); if (!letters.length) await sleep(250); }
  check("they're told by email, and people it made an account for aren't", letters.some((one) => /You’re now in/.test(one.Subject)) && (await told(at("nina"))).length === 0, letters.map((one) => one.Subject));
  const hers = (await ashaIn("GET", "/me/export")).body.companyDirectories;
  check("what the directory says about her is in the data she can download", hers?.length === 1 && hers[0].email === at("asha") && hers[0].organisation === `${tag} Ltd` && hers[0].active === true, hers);
  const adilThere = await ask("POST", "/Users", okta("Adil", at("adil")));
  check("a member it now looks after keeps the role they had", adilThere.status === 201 && (await roleOf(org, adminId)) === "admin");
  const guarded = await Promise.all([ask("POST", "/Users", okta("Kit", at("kit"))), ask("POST", "/Users", okta("Root", at("root")))]);
  check("an account with two-factor sign-in, or an instance admin's, isn't taken in without its person", guarded.every((one) => one.status === 409 && /agree/.test(one.body.detail)) && !(await roleOf(org, kit)) && !(await roleOf(org, rootId)), guarded.map((one) => one.text));
  await db.insert(member).values({ id: randomUUID(), organizationId: org, userId: kit, role: "member", createdAt: new Date() });
  const kitThere = await ask("POST", "/Users", okta("Kit", at("kit")));
  check("once they've joined, it works", kitThere.status === 201, kitThere.text);
  const ravi = await ask("POST", "/Users", okta("Ravi", at("ravi")));
  const raviHere = await whoIs(at("ravi"));
  check("an account nobody ever confirmed becomes theirs, without the password someone put on it", ravi.status === 201 && raviHere.id === squatter && raviHere.emailVerified && (await db.select().from(account).where(eq(account.userId, squatter))).length === 0, ravi.text);
  await db.insert(invitation).values({ id: `inv-${tag}`, organizationId: org, email: at("iris"), role: "admin", status: "pending", expiresAt: new Date(Date.now() + 3600_000), inviterId: ownerId, createdAt: new Date() });
  await ask("POST", "/Users", okta("Iris", at("iris")));
  check("someone who'd been invited has the role from the invitation", (await roleOf(org, (await whoIs(at("iris"))).id)) === "admin");

  // Leaving.
  const quiet = await ask("PATCH", `/Users/${ashaThere.body.id}`, entra({ op: "Replace", path: 'phoneNumbers[type eq "work"].value', value: "+1 555 0199" }, { op: "Add", path: `${ENTERPRISE}:department`, value: "Elsewhere" }));
  check("a change to things that aren't kept is fine, and changes nothing", quiet.status === 200 && quiet.body.id === ashaThere.body.id && quiet.body.active === true && !/555/.test(quiet.text), quiet.text);
  check("she's at work in a room", before.status === 200 && (await me(ashaIn))?.id === asha, before.status);
  const off = await ask("PATCH", `/Users/${ashaThere.body.id}`, entra({ op: "Replace", path: "active", value: "False" }));
  check("switched off in the directory, she's out of the organisation", off.status === 200 && off.body.active === false && (await roleOf(org, asha)) === null, off.text);
  check("out of its rooms, and signed out", (await placeIn(room, asha))?.status === "removed" && (await me(ashaIn)) === null && (await db.select().from(session).where(eq(session.userId, asha))).length === 0);
  const again = await signIn(at("asha"));
  check("her account is still hers, without the organisation in it", again.answer.status === 200 && (await again("GET", `/rooms/${room}`)).status === 404);
  const on = await ask("PATCH", `/Users/${ashaThere.body.id}`, entra({ op: "Replace", path: "active", value: "True" }));
  check("switched on again, she's back where she was", on.status === 200 && (await roleOf(org, asha)) === "member" && (await placeIn(room, asha))?.status === "active" && (await again("GET", `/rooms/${room}`)).status === 200, on.text);
  const gone = await ask("DELETE", `/Users/${nina.body.id}`);
  check("deleted there, someone is out here, with their account left", gone.status === 204 && (await roleOf(org, ninaHere.id)) === null && Boolean(await whoIs(at("nina"))) && (await ask("GET", `/Users/${nina.body.id}`)).status === 404);
  const rehired = await ask("POST", "/Users", okta("Nina", at("nina")));
  check("and the same account when they come back", rehired.status === 201 && (await whoIs(at("nina"))).id === ninaHere.id && (await roleOf(org, ninaHere.id)) === "member", rehired.text);

  // Owners.
  await db.insert(member).values({ id: randomUUID(), organizationId: org, userId: bossId, role: "owner", createdAt: new Date() });
  const boss = await ask("POST", "/Users", okta("Bo", at("boss")));
  await db.update(member).set({ role: "member" }).where(and(eq(member.organizationId, org), eq(member.userId, ownerId)));
  const last = await ask("DELETE", `/Users/${boss.body.id}`);
  check("the last owner isn't taken out, and it says why", last.status === 409 && /only owner/.test(last.body.detail) && (await roleOf(org, bossId)) === "owner" && (await ask("GET", `/Users/${boss.body.id}`)).status === 200, last.text);
  await db.update(member).set({ role: "owner" }).where(and(eq(member.organizationId, org), eq(member.userId, ownerId)));
  check("the owners see that too", /only owner/.test((await owner("GET", settings)).body.refused?.why ?? ""));
  const then = await ask("DELETE", `/Users/${boss.body.id}`);
  check("with another owner there, they are, and the warning goes", then.status === 204 && (await roleOf(org, bossId)) === null && (await owner("GET", settings)).body.refused === null, then.text);

  // Groups.
  const made = await ask("POST", "/Groups", { schemas: [`${CORE}:Group`, "http://schemas.microsoft.com/2006/11/ResourceManagement/ADSCIM/2.0/Group"], externalId: "g-1", displayName: "CodeChatter admins" });
  const groupId = made.body?.id;
  await ask("PATCH", `/Groups/${groupId}`, entra({ op: "Add", path: "members", value: [{ value: ashaThere.body.id }] }));
  check("a group is only a list until it's chosen", made.status === 201 && (await roleOf(org, asha)) === "member" && (await owner("GET", settings)).body.groups.some((group) => group.id === groupId && group.people === 1), made.text);
  const chosen = await owner("PUT", `${settings}/admins`, { groupId });
  check("chosen for the admins, whoever is in it is one, and others it looks after aren't", chosen.status === 200 && chosen.body.admins.name === "CodeChatter admins" && (await roleOf(org, asha)) === "admin" && (await roleOf(org, adminId)) === "member", chosen.text);
  check("the owner stays an owner", (await roleOf(org, ownerId)) === "owner");
  await ask("PATCH", `/Groups/${groupId}`, entra({ op: "Remove", path: `members[value eq "${ashaThere.body.id}"]` }, { op: "Add", path: "members", value: [{ value: rehired.body.id }] }));
  check("moving in and out of it changes that at once", (await roleOf(org, asha)) === "member" && (await roleOf(org, ninaHere.id)) === "admin");
  const nobody = await owner("PUT", `${settings}/admins`, { groupId: randomUUID() });
  check("a group that isn't there can't be chosen", nobody.status === 404);
  await ask("DELETE", `/Groups/${groupId}`);
  check("deleting the group takes the role with it, and the owners can tell", (await roleOf(org, ninaHere.id)) === "member" && (await owner("GET", settings)).body.admins?.name === null);
  await owner("PUT", `${settings}/admins`, { groupId: null });

  // Names and addresses.
  const renamed = await ask("PATCH", `/Users/${rehired.body.id}`, entra({ op: "Replace", value: { displayName: "Nina New", userName: at("nina.new") } }, { op: "Replace", path: 'emails[type eq "work"].value', value: at("nina.new") }));
  const ninaNow = (await db.select().from(user).where(eq(user.id, ninaHere.id)))[0];
  check("an account it made follows its name and address", renamed.status === 200 && ninaNow.name === "Nina New" && ninaNow.email === at("nina.new") && ninaNow.emailVerified, { renamed: renamed.text, ninaNow });
  const moved = await ask("PATCH", `/Users/${rehired.body.id}`, entra({ op: "Replace", path: 'emails[type eq "work"].value', value: "nina@elsewhere.example" }));
  check("but not to an address that isn't the organisation's", moved.status === 409 && (await db.select().from(user).where(eq(user.id, ninaHere.id)))[0].email === at("nina.new"), moved.text);
  await ask("PATCH", `/Users/${ashaThere.body.id}`, entra({ op: "Replace", path: "displayName", value: "Someone Else" }, { op: "Replace", path: 'emails[type eq "work"].value', value: at("asha.new") }));
  const ashaNow = (await db.select().from(user).where(eq(user.id, asha)))[0];
  check("an account that was there before keeps its own", ashaNow.name === "Asha Own Name" && ashaNow.email === at("asha"), ashaNow);

  // With single sign-on.
  const provider = await owner("PUT", `/orgs/${org}/sso`, { name: "Example Ltd", issuer: idp.issuer, clientId: idp.clientId, clientSecret: idp.clientSecret });
  idp.people.tomas = { sub: "tomas", email: at("tomas"), email_verified: true, name: "Tomas" };
  const tomas = await ask("POST", "/Users", okta("Tomas", at("tomas")));
  const tomasIn = await through(`sso-${org}`, "tomas");
  const tomasId = (await whoIs(at("tomas"))).id;
  check("someone it added signs in with single sign-on, to that account", provider.status === 200 && !tomasIn.error && (await me(tomasIn.who))?.id === tomasId, tomasIn.error ?? provider.text);
  await ask("PATCH", `/Users/${tomas.body.id}`, entra({ op: "Replace", path: "active", value: false }));
  check("taken out, that sign-in is over", (await me(tomasIn.who)) === null);
  const back = await through(`sso-${org}`, "tomas");
  check("and the provider can't bring them back in, even if it still would", back.error === "SSO_TAKEN_OUT" && (await roleOf(org, tomasId)) === null, back);
  await ask("PATCH", `/Users/${tomas.body.id}`, entra({ op: "Replace", path: "active", value: true }));
  const returned = await through(`sso-${org}`, "tomas");
  check("put back by the directory, they come in again", !returned.error && (await me(returned.who))?.id === tomasId, returned.error);

  // What it can't make sense of.
  const odd = await Promise.all([ask("POST", "/Users", "{not json"), ask("POST", "/Users", {}), ask("PATCH", `/Users/${tomas.body.id}`, { schemas: [PATCH] }), ask("PUT", `/Users/${tomas.body.id}`, []), ask("GET", "/Users?filter=nonsense"), ask("GET", "/Users/none"), ask("OPTIONS", "/Users")]);
  check("mistakes are refused as mistakes", odd.every((one) => one.status >= 400 && one.status < 500 || one.status === 204), odd.map((one) => `${one.status} ${one.text.slice(0, 80)}`));

  // What's written down.
  const log = await db.select({ action: auditEvents.action, target: auditEvents.targetId, data: auditEvents.data }).from(auditEvents).where(eq(auditEvents.orgId, org));
  const has = (action, target) => log.some((one) => one.action === action && (!target || one.target === target));
  const changes = log.filter((one) => one.action === "org.scim").length;
  check("the organisation's log has who was added, taken out and made an admin", has("org.scim.add", ninaHere.id) && has("org.scim.remove", asha) && has("org.scim.role", asha) && changes === 4, { changes, actions: [...new Set(log.map((one) => one.action))] });
  check("and never the token", !JSON.stringify(log).includes(token) && !JSON.stringify(log).includes(token.slice(8, 30)));

  // Disconnecting.
  const people = await db.select({ userId: member.userId }).from(member).where(eq(member.organizationId, org));
  const ended = await owner("DELETE", settings);
  const [left, groupsLeft, tombs, bindings] = await Promise.all([scimUser, scimGroup, scimIdentityTombstone, scimConnectionBinding].map((table) => db.select().from(table).where(eq(table.provisioningDomainId, org))));
  check("disconnected, the token stops and what it said is forgotten", ended.status === 200 && ended.body.token === null && (await ask("GET", "/Users")).status === 401 && [left, groupsLeft, tombs, bindings].every((rows) => rows.length === 0) && (await db.select().from(scimSubject).where(inArray(scimSubject.userId, people.map((one) => one.userId)))).length === 0, ended.text);
  check("everyone who was a member still is", (await db.select().from(member).where(eq(member.organizationId, org))).length === people.length);
  const token2 = (await owner("POST", `${settings}/token`)).body.token;
  check("connected again, it takes up the people who are there", (await directory(token2)("POST", "/Users", okta("Asha", at("asha")))).status === 201 && (await db.select().from(member).where(eq(member.organizationId, org))).length === people.length);
  await db.delete(organization).where(eq(organization.id, org));
  check("an organisation that's deleted takes it all with it", (await db.select().from(scimUser).where(eq(scimUser.provisioningDomainId, org))).length === 0 && (await directory(token2)("GET", "/Users")).status === 401);
} catch (error) {
  check("the run didn't stop early", false, error?.stack ?? String(error));
} finally {
  child.kill();
  await db.delete(organization).where(like(organization.slug, `${tag}%`));
  const ids = (await db.select({ id: user.id }).from(user).where(like(user.email, `%${tag}%`))).map((one) => one.id);
  if (ids.length) {
    await db.delete(auditEvents).where(inArray(auditEvents.actorId, ids));
    await db.delete(organization).where(inArray(organization.slug, ids.map((id) => `u-${id}`)));
    await db.delete(user).where(inArray(user.id, ids));
  }
  await close();
  idp.close();
  dns.close();
}
console.log(`\n${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
