// An organisation's single sign-on, against a stand-in identity provider with real signed tokens and a DNS server of its own (mock-idp.mjs): setting it
// up and who may, proving a domain, who gets in as whom and who's refused, what's kept, asking everyone for it, and sign-ins ending on time. An API of
// its own on :4036, and throwaway accounts and organisations.
//   node --env-file=../../.env test/sso.e2e.mjs        (from apps/api, with the dev stack running: it uses the watcher's dist)
import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

import { hashPassword } from "@codechatter/auth";
import { createDb, orgPersonFacts, schema } from "@codechatter/db";
import { and, desc, eq, inArray, like } from "drizzle-orm";

import { startDns, startIdp } from "./mock-idp.mjs";

const PORT = 4036;
const ORIGIN = "http://localhost:8080";
const API = `http://127.0.0.1:${PORT}/api`;
const PASSWORD = "a-long-password-1";
let passed = 0;
let failed = 0;
const check = (name, ok, detail = "") => {
  if (ok) passed += 1;
  else failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || !detail ? "" : `\n        ${(typeof detail === "string" ? detail : JSON.stringify(detail)).slice(0, 500)}`}`);
};

const tag = `sso-${randomBytes(4).toString("hex")}`;
const DOMAIN = `${tag}.example`;
const at = (name) => `${name}@${DOMAIN}`;
const idp = await startIdp();
const dns = await startDns();
const child = spawn(process.execPath, ["--enable-source-maps", "--env-file-if-exists=../../.env", "dist/main.js"], {
  env: { ...process.env, API_PORT: String(PORT), LOG_LEVEL: "warn", NODE_ENV: "test", APP_URL: ORIGIN, SSO_PRIVATE_HOSTS: idp.host, SSO_DNS_SERVER: dns.address, SMTP_HOST: "localhost", SMTP_PORT: "1025", SMTP_USER: "", SMTP_PASS: "" },
  stdio: ["ignore", "ignore", "inherit"],
});
const { db, close } = createDb(process.env.DATABASE_URL, { max: 3, dataKey: process.env.DATA_KEY });
const { account, agentTokens, auditEvents, invitation, member, orgSso, organization, session, user } = schema;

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

try {
  for (let tries = 0; !(await fetch(`${API}/healthz`).then(() => true, () => false)); tries += 1) {
    if (child.exitCode !== null || tries > 240) throw new Error("The API didn't start.");
    await sleep(250);
  }
  const outside = `${tag}@elsewhere.example`;
  const [ownerId, adminId, asha, contractor, careful, rivalId] = await Promise.all([
    person("Olga", `${tag}-owner@owners.example`), person("Adil", at("adil")), person("Asha", at("asha")), person("Cora", outside), person("Kit", at("kit"), { twoFactorEnabled: true }), person("Rival", `${tag}-rival@rivals.example`),
  ]);
  const squatter = await person("Squatter", at("ravi"), { emailVerified: false });
  const [owner, rival] = await Promise.all([signIn(`${tag}-owner@owners.example`), signIn(`${tag}-rival@rivals.example`)]);
  const org = (await owner("POST", "/auth/organization/create", { name: `${tag} Ltd`, slug: tag })).body.id;
  const other = (await rival("POST", "/auth/organization/create", { name: `${tag} rival`, slug: `${tag}-rival` })).body.id;
  await db.insert(member).values([{ id: randomUUID(), organizationId: org, userId: adminId, role: "admin", createdAt: new Date() }, { id: randomUUID(), organizationId: org, userId: contractor, role: "member", createdAt: new Date() }]);
  const providerId = `sso-${org}`;
  const settings = `/orgs/${org}/sso`;
  const provider = { name: "Example Ltd", issuer: idp.issuer, clientId: idp.clientId, clientSecret: idp.clientSecret };

  // Setting it up.
  const admin = await signIn(at("adil"));
  const tries = await Promise.all([admin("GET", settings), admin("PUT", settings, provider), admin("DELETE", settings), admin("PUT", `${settings}/rules`, { required: false, sessionHours: 24 }), admin("POST", `${settings}/domains`, { domain: DOMAIN }), rival("GET", settings)]);
  check("only the organisation's owners can see or change it, not its admins", tries.every((one) => one.status === 403), tries.map((one) => one.status));
  const [own] = await db.select({ id: organization.id }).from(organization).where(eq(organization.slug, `u-${ownerId}`));
  check("a personal workspace can't have it", !own || (await owner("GET", `/orgs/${own.id}/sso`)).status === 403);
  const refused = [];
  for (const wrong of [{ issuer: "https://10.0.0.5" }, { issuer: "https://169.254.169.254/latest" }, { issuer: "http://id.example.com" }, { issuer: ORIGIN }, { clientSecret: undefined }]) refused.push(await owner("PUT", settings, { ...provider, ...wrong }));
  check("a provider has to be on the internet, over https, or named by whoever runs the server, and have a secret", refused.every((one) => one.status === 400), refused.map((one) => one.text));
  idp.describe = { issuer: "https://login.example.com/{tenantid}/v2.0" };
  const anyone = await owner("PUT", settings, provider);
  idp.describe = { issuer: "https://someone-else.example" };
  const wrongName = await owner("PUT", settings, provider);
  idp.describe = { token_endpoint: "https://10.0.0.8/token" };
  const inside = await owner("PUT", settings, provider);
  idp.describe = {};
  check("one for any company's accounts, one with another name, and one that would have this server call inside its network are refused", [anyone, wrongName, inside].every((one) => one.status === 400) && /tenant/.test(anyone.text) && /calls itself/.test(wrongName.text), [anyone.text, wrongName.text, inside.text]);
  const saved = await owner("PUT", settings, provider);
  check("the owner connects it, and the secret isn't shown again", saved.status === 200 && saved.body.provider.issuer === idp.issuer && !saved.text.includes(idp.clientSecret) && saved.body.redirectUri === `${ORIGIN}/api/auth/sso/callback/${providerId}`, saved.text);
  const [row] = await db.select().from(orgSso).where(eq(orgSso.orgId, org));
  check("it's sealed in the database", (row.clientSecretSealed.startsWith("cc1:") || row.clientSecretSealed.startsWith("v1.")) && !JSON.stringify(row).includes(idp.clientSecret));

  // A domain nobody has proved.
  idp.people = { "id-new": { email: at("nadia"), email_verified: true, name: "Nadia", picture: "https://pictures.example/1.png" } };
  const lookup = async (domain) => (await visitor()("GET", `/sso/for?domain=${encodeURIComponent(domain)}`)).body.sso;
  check("before a domain is proved nobody can come in through it", (await lookup(DOMAIN)) === null && (await through(providerId, "id-new")).start.status === 404);
  const added = await owner("POST", `${settings}/domains`, { domain: `https://${DOMAIN.toUpperCase()}/` });
  const { record } = added.body.domains[0];
  check("adding one says which record to make", added.status === 200 && record.name === `_codechatter.${DOMAIN}` && /^codechatter-domain=.{20,}$/.test(record.value), added.text);
  const early = await owner("POST", `${settings}/domains/${DOMAIN}/check`);
  dns.records[record.name] = ["v=spf1 -all", "codechatter-domain=not-this-one"];
  const wrongRecord = await owner("POST", `${settings}/domains/${DOMAIN}/check`);
  check("without the record, or with another, it isn't proved", early.status === 409 && /no record/.test(early.text) && wrongRecord.status === 409 && /not this one/.test(wrongRecord.text), [early.text, wrongRecord.text]);
  check("and still nobody comes in", (await lookup(DOMAIN)) === null);
  dns.records[record.name].push(record.value);
  const proved = await owner("POST", `${settings}/domains/${DOMAIN}/check`);
  check("with it, it is", proved.status === 200 && proved.body.domains[0].verifiedAt && proved.body.signInUrl === `${ORIGIN}/sign-in?sso=${DOMAIN}`, proved.text);
  const found = await lookup(DOMAIN);
  check("the sign-in page is told the name, and nothing else", JSON.stringify(found) === JSON.stringify({ providerId, name: "Example Ltd", required: false }), found);
  check("a domain below it, or one like it, is nobody's", (await lookup(`mail.${DOMAIN}`)) === null && (await lookup(`x${DOMAIN}`)) === null);

  // Someone new.
  const nadia = await through(providerId, "id-new");
  const profile = await me(nadia.who);
  if (profile) made.push(profile.id);
  check("someone new gets an account, and lands where they were going", nadia.to?.pathname === "/dashboard" && profile?.email === at("nadia") && profile.name === "Nadia", [nadia.error, nadia.why, profile]);
  const [nadiaRow] = await db.select().from(user).where(eq(user.email, at("nadia")));
  const [nadiaMember] = await db.select().from(member).where(and(eq(member.organizationId, org), eq(member.userId, nadiaRow.id)));
  check("their address is confirmed, their picture isn't fetched from there, and they're a member", nadiaRow.emailVerified === true && nadiaRow.image === null && nadiaMember?.role === "member", [nadiaRow, nadiaMember]);
  const [kept] = await db.select().from(account).where(and(eq(account.userId, nadiaRow.id), eq(account.providerId, providerId)));
  check("none of the provider's tokens are kept", kept.accountId === "id-new" && kept.accessToken === null && kept.refreshToken === null && kept.idToken === null, kept);
  const [open] = await db.select().from(session).where(eq(session.userId, nadiaRow.id));
  const hours = (open.endsAt.getTime() - Date.now()) / 3600_000;
  check("the sign-in is for a day, in that organisation", hours > 23.9 && hours <= 24 && open.expiresAt.getTime() === open.endsAt.getTime() && open.activeOrganizationId === org && open.ssoProviderId === providerId, open);
  const uses = await Promise.all(Array.from({ length: 5 }, () => nadia.who("GET", "/auth/get-session")));
  const [later] = await db.select().from(session).where(eq(session.userId, nadiaRow.id));
  check("using it doesn't make it longer, or write to the database each time", uses.every((one) => one.body.user) && later.expiresAt.getTime() === open.expiresAt.getTime() && later.updatedAt.getTime() === open.updatedAt.getTime(), later);
  const stayed = nadia.answer.set.find((one) => /session_token=/.test(one));
  check("closing the browser doesn't end it", /max-age=\d{4,}/i.test(stayed ?? ""), stayed);

  // Someone who's here already.
  idp.people["id-asha"] = { email: at("Asha").replace("asha", "Asha"), email_verified: true, name: "Asha at work" };
  await db.insert(invitation).values({ id: randomUUID(), organizationId: org, email: at("asha"), role: "admin", status: "pending", expiresAt: new Date(Date.now() + 86_400_000), createdAt: new Date(), inviterId: ownerId });
  const ashaIn = await through(providerId, "id-asha");
  const ashaMe = await me(ashaIn.who);
  const [ashaMember] = await db.select().from(member).where(and(eq(member.organizationId, org), eq(member.userId, asha)));
  check("someone with an account comes in as themselves, with their own name", ashaMe?.id === asha && ashaMe.name === "Asha", [ashaIn.error, ashaIn.why, ashaMe]);
  check("with the role they were invited with, and the invitation is used up", ashaMember?.role === "admin" && (await db.select().from(invitation).where(eq(invitation.organizationId, org)))[0].status === "accepted", ashaMember);
  const letters = async (to) => (await (await fetch(`http://localhost:8025/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`)).json().catch(() => ({ messages: [] }))).messages ?? [];
  let mail = [];
  for (let n = 0; n < 20 && !mail.length; n += 1) (mail = await letters(at("asha")), mail.length || (await sleep(250)));
  check("they're told by email, and someone new isn't", mail.some((one) => /single sign-on/.test(one.Subject)) && (await letters(at("nadia"))).length === 0, mail.map((one) => one.Subject));
  const again = await through(providerId, "id-asha");
  check("the second time is the same person", (await me(again.who))?.id === asha && (await db.select().from(account).where(eq(account.userId, asha))).length === 2);
  idp.people["id-ravi"] = { email: at("ravi"), name: "Ravi" };
  const ravi = await through(providerId, "id-ravi");
  check("an account someone made with their address and never confirmed is theirs now, without that password", (await me(ravi.who))?.id === squatter && (await signIn(at("ravi"))).answer.status === 401, [ravi.error, ravi.why]);

  // Who's refused.
  const accounts = async () => (await db.select({ id: user.id }).from(user).where(like(user.email, `%${tag}%`))).length;
  const count = await accounts();
  Object.assign(idp.people, {
    "id-out": { email: `boss@other-${DOMAIN}`, email_verified: true }, "id-sub": { email: `boss@mail.${DOMAIN}`, email_verified: true }, "id-two": { email: `boss@evil.example@${DOMAIN}`, email_verified: true },
    "id-unsure": { email: at("adil"), email_verified: false }, "id-asha-2": { email: at("asha"), email_verified: true }, "id-none": { name: "No address" }, "id-kit": { email: at("kit"), email_verified: true, name: "Kit" },
  });
  const errors = {};
  for (const sub of ["id-out", "id-sub", "id-two", "id-unsure", "id-asha-2", "id-none", "id-kit"]) {
    const one = await through(providerId, sub);
    errors[sub] = one.error;
    if (await me(one.who)) errors[sub] = "came in";
  }
  check("an address elsewhere, below the domain, or with two @ in it is refused", ["id-out", "id-sub", "id-two"].every((sub) => errors[sub] && errors[sub] !== "came in"), errors);
  check("one the provider says isn't confirmed is too", errors["id-unsure"] === "SSO_EMAIL_UNVERIFIED", errors);
  check("a second person with someone's address doesn't get their account", errors["id-asha-2"] === "SSO_OTHER_PERSON", errors);
  check("no address, no account", errors["id-none"] === "invalid_provider", errors);
  check("someone with two-factor on who isn't in the organisation isn't stepped over", errors["id-kit"] === "SSO_SIGN_IN_FIRST", errors);
  for (const wrong of ["signature", "audience", "issuer", "expired", "subject", "denied"]) {
    idp.wrong = wrong;
    const one = await through(providerId, "id-asha");
    errors[wrong] = (await me(one.who)) ? "came in" : one.error;
  }
  idp.wrong = null;
  check("a token signed by someone else, for another app, from elsewhere, out of date or about someone else is refused, and so is a no", ["signature", "audience", "issuer", "expired", "subject", "denied"].every((one) => errors[one] && errors[one] !== "came in"), errors);
  const replay = await visitor()("GET", again.back.replace(`${ORIGIN}/api`, API));
  const twice = await again.who("GET", again.back.replace(`${ORIGIN}/api`, API));
  check("a way back in can't be used from another browser, or twice", [replay, twice].every((one) => /error=/.test(one.location ?? "") && new URL(one.location, ORIGIN).pathname === "/sign-in"), [replay.location, twice.location]);
  check("nobody refused left an account behind", (await accounts()) === count, [count, await accounts()]);
  // Kit's second step can't be typed here, so their own browser is a sign-in made by hand.
  const kitIn = await through(providerId, "id-kit", await asSignedIn(careful));
  check("once they're signed in themselves, they can connect it", kitIn.error === null && (await me(kitIn.who))?.id === careful, [kitIn.error, kitIn.why]);

  // What the sign-in library's plugin would also do.
  const plugin = await Promise.all([
    owner("POST", "/auth/sso/register", { providerId: "sso-mine", issuer: idp.issuer, domain: "gmail.com", oidcConfig: { clientId: "a", clientSecret: "b" } }),
    owner("GET", "/auth/sso/providers"), owner("GET", `/auth/sso/get-provider?providerId=${providerId}`), owner("POST", "/auth/sso/update-provider", { providerId, issuer: "https://evil.example" }), owner("POST", "/auth/sso/delete-provider", { providerId }),
    owner("POST", "/auth/sso/request-domain-verification", { providerId }), owner("POST", "/auth/sso/verify-domain", { providerId }), visitor()("GET", `/auth/sso/callback?code=1&state=2`),
    visitor()("GET", `/auth/sso/saml2/sp/metadata?providerId=${providerId}`), visitor()("POST", `/auth/sso/saml2/sp/acs/${providerId}`, { SAMLResponse: "PHg+" }), visitor()("POST", `/auth/sso/saml2/callback/${providerId}`, { SAMLResponse: "PHg+" }),
  ]);
  check("the sign-in library can't be asked to add, show or change a provider, or to take SAML", plugin.every((one) => one.status === 404), plugin.map((one) => `${one.status} ${one.text.slice(0, 60)}`));
  const start = (body) => visitor()("POST", "/auth/sign-in/sso", { providerId, callbackURL: "/dashboard", errorCallbackURL: "/sign-in", ...body });
  const starts = await Promise.all([start({ email: at("asha") }), start({ providerId: undefined, domain: DOMAIN }), start({ scopes: ["openid", "offline_access"] }), start({ additionalParams: { prompt: "none" } }), start({ callbackURL: "https://evil.example" }), start({ callbackURL: "//evil.example" }), start({ errorCallbackURL: "/\\evil.example" })]);
  check("starting says which provider and which of our pages, and nothing more", starts.every((one) => one.status === 400 || one.status === 403) && (await start({ loginHint: at("asha") })).status === 200, starts.map((one) => one.status));
  const signUps = await Promise.all([at("new"), at("asha")].map((email) => visitor()("POST", "/auth/sign-up/email", { name: "New", email, password: PASSWORD })));
  check("an account with a password isn't made with an address there, whether there's one already or not", signUps.every((one) => one.status === 403 && one.body.code === "SSO_SIGN_UP"), signUps.map((one) => one.text));

  // Asking everyone for it.
  const rules = (required, sessionHours = 24) => owner("PUT", `${settings}/rules`, { required, sessionHours });
  const [adil, cora] = await Promise.all([signIn(at("adil")), signIn(outside)]);
  const byPassword = await signIn(at("asha"));
  check("until it's asked for, a password still works", [adil, cora, byPassword].every((one) => one.answer.status === 200), byPassword.answer.text);
  const turnedOn = await rules(true);
  check("the owner asks members to use it", turnedOn.status === 200 && turnedOn.body.required === true && turnedOn.body.people.elsewhere === 2 && turnedOn.body.people.connected === 3 + 1, turnedOn.text);
  check("what they had open with a password ends, and through the provider it stays", (await me(byPassword)) === null && (await me(adil)) === null && (await me(again.who))?.id === asha);
  check("the owners, and people with an address elsewhere, stay in", (await me(owner))?.id === ownerId && (await me(cora))?.id === contractor);
  const held = await signIn(at("asha"));
  check("a password isn't enough any more, and it says why", held.answer.status === 403 && held.answer.body.code === "SSO_REQUIRED" && /Example Ltd/.test(held.answer.text), held.answer.text);
  check("a wrong one is only wrong", (await signIn(at("asha"), "not-the-password-1")).answer.status === 401);
  check("an owner's, and someone's from elsewhere, still is", (await signIn(`${tag}-owner@owners.example`)).answer.status === 200 && (await signIn(outside)).answer.status === 200);
  const linked = (await again.who("GET", "/auth/list-accounts")).body.find((one) => one.providerId === providerId);
  const unlinked = await again.who("POST", "/auth/unlink-account", { providerId, accountId: linked?.id ?? "" });
  check("they can't disconnect it", unlinked.status === 403 && /stays connected/.test(unlinked.text), unlinked.text);
  const mine = (await again.who("GET", "/sso/mine")).body;
  check("their account's page says it's asked for", JSON.stringify(mine) === JSON.stringify({ connected: [{ providerId, name: "Example Ltd", required: true }], available: null }), mine);
  const facts = await Promise.all([asha, contractor, ownerId].map((id) => orgPersonFacts(db, org, id)));
  check("where two-factor is asked for too, the provider's own is enough, and only for them", facts[0].twoFactor && !facts[1].twoFactor && !facts[2].twoFactor, facts);
  // Someone who was in before it was asked for, whose sign-in nobody ended: it's refused when it would be made longer.
  const slipped = await asSignedIn(adminId, { expiresAt: new Date(Date.now() + 86_400_000) });
  await slipped("GET", "/auth/get-session");
  check("a sign-in that slipped through ends when it would be renewed", (await me(slipped)) === null);

  // What someone left working.
  const token = (await again.who("POST", "/me/agents", { name: "Mine", access: "read", days: 30, rooms: null })).body;
  const agent = async () => (await fetch(`${API}/v1/rooms`, { headers: { authorization: `Bearer ${token.token}` } })).status;
  const before = token.token ? await agent() : `no token: ${JSON.stringify(token)}`;
  await db.update(account).set({ updatedAt: new Date(Date.now() - 31 * 86_400_000) }).where(and(eq(account.userId, asha), eq(account.providerId, providerId)));
  const lapsed = await agent();
  await through(providerId, "id-asha");
  check("their agents stop when they haven't come in for 30 days, and go on when they do", before === 200 && lapsed === 401 && (await agent()) === 200, [before, lapsed]);

  // Ending on time.
  await db.update(session).set({ createdAt: new Date(Date.now() - 13 * 3600_000) }).where(eq(session.token, tokenOf(again.who)));
  check("13 hours in, a sign-in for a day goes on", (await me(again.who))?.id === asha);
  await rules(true, 12);
  let gone = false;
  for (let n = 0; n < 60 && !gone; n += 1) {
    await sleep(500);
    gone = (await db.select().from(session).where(eq(session.token, tokenOf(again.who)))).length === 0;
  }
  check("made 12 hours, it ends within half a minute, for whoever is in already", gone && (await me(again.who)) === null);
  const shorter = await through(providerId, "id-asha");
  const [newest] = await db.select().from(session).where(eq(session.userId, asha)).orderBy(desc(session.createdAt)).limit(1);
  check("and the next one is for 12", Math.abs((newest.endsAt.getTime() - Date.now()) / 3600_000 - 12) < 0.1, newest);

  // Another provider, and another organisation.
  const swapped = await owner("PUT", settings, { ...provider, clientId: "another-app" });
  const renamed = await owner("PUT", settings, { name: "Example", issuer: idp.issuer, clientId: idp.clientId });
  check("the client can't be swapped under people who use it, and the rest can change without the secret", swapped.status === 409 && renamed.status === 200 && renamed.body.provider.name === "Example", [swapped.text, renamed.text]);
  const theirRecord = (await rival("POST", `/orgs/${other}/sso/domains`, { domain: DOMAIN })).body.domains[0].record;
  dns.records[record.name].push(theirRecord.value);
  const both = await rival("POST", `/orgs/${other}/sso/domains/${DOMAIN}/check`);
  check("a domain that's proved is one organisation's, while its record is there", both.status === 409 && /Another organisation/.test(both.text), both.text);
  dns.records[record.name] = [theirRecord.value];
  const moved = await rival("POST", `/orgs/${other}/sso/domains/${DOMAIN}/check`);
  check("with the record gone it goes to whoever has it now, and the first is told", moved.status === 200 && (await owner("GET", settings)).body.domains[0].verifiedAt === null && (await db.select().from(auditEvents).where(eq(auditEvents.orgId, org))).some((one) => one.data?.domainLost === DOMAIN), moved.text);
  check("and nobody comes in through the first any more", (await through(providerId, "id-asha")).start.status === 404 && (await lookup(DOMAIN)) === null);
  dns.records[record.name] = [record.value];
  await rival("DELETE", `/orgs/${other}/sso/domains/${DOMAIN}`);
  await owner("POST", `${settings}/domains/${DOMAIN}/check`);

  // Leaving, and turning it off.
  const [leaving] = await db.select().from(member).where(and(eq(member.organizationId, org), eq(member.userId, nadiaRow.id)));
  const removed = await owner("POST", "/auth/organization/remove-member", { memberIdOrEmail: leaving.id, organizationId: org });
  check("someone taken out of the organisation isn't connected to it either", removed.status === 200 && (await db.select().from(account).where(and(eq(account.userId, nadiaRow.id), eq(account.providerId, providerId)))).length === 0, removed.text);
  idp.people["id-olga"] = { email: at("olga"), email_verified: true, name: "Olga" };
  const second = await through(providerId, "id-olga");
  const olga = await me(second.who);
  made.push(olga.id);
  await db.update(member).set({ role: "owner" }).where(and(eq(member.organizationId, org), eq(member.userId, olga.id)));
  const sawed = await second.who("DELETE", settings);
  check("an owner who's in through it can't cut off the branch they sit on", sawed.status === 409 && /another way/.test(sawed.text), sawed.text);
  const off = await owner("DELETE", settings);
  check("disconnecting forgets the provider and who was who there", off.status === 200 && off.body.provider === null && (await db.select().from(account).where(eq(account.providerId, providerId))).length === 0, off.text);
  check("and ends every sign-in made through it", (await me(shorter.who)) === null && (await me(second.who)) === null && (await db.select().from(session).where(eq(session.ssoProviderId, providerId))).length === 0);
  check("a password works again", (await signIn(at("asha"))).answer.status === 200);
  const log = await db.select().from(auditEvents).where(eq(auditEvents.orgId, org));
  check("the audit log has all of it, without the secret", log.filter((one) => one.action === "org.sso").length >= 7 && log.filter((one) => one.action === "org.sso.connect").length >= 5 && !JSON.stringify(log).includes(idp.clientSecret), log.map((one) => one.action));
} catch (error) {
  failed += 1;
  console.error(error);
} finally {
  await db.delete(organization).where(inArray(organization.slug, [tag, `${tag}-rival`]));
  const people = (await db.select({ id: user.id }).from(user).where(like(user.email, `%${tag}%`))).map((one) => one.id);
  const ids = [...new Set([...made, ...people])];
  await db.delete(auditEvents).where(inArray(auditEvents.actorId, ids));
  await db.delete(agentTokens).where(inArray(agentTokens.userId, ids));
  await db.delete(organization).where(inArray(organization.slug, ids.map((id) => `u-${id}`)));
  await db.delete(user).where(inArray(user.id, ids));
  child.kill();
  idp.close();
  dns.close();
  await close();
}
console.log(`\n${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);

/** A browser that's signed in as someone without going through sign-in. */
async function asSignedIn(userId, more = {}) {
  const { createHmac } = await import("node:crypto");
  const token = randomBytes(24).toString("base64url").replace(/[-_]/g, "a");
  await db.insert(session).values({ id: randomUUID(), token, userId, expiresAt: new Date(Date.now() + 29.5 * 86_400_000), createdAt: new Date(), updatedAt: new Date(), ...more });
  const signature = createHmac("sha256", process.env.BETTER_AUTH_SECRET).update(token).digest("base64");
  return visitor(jar(`cc.session_token=${encodeURIComponent(`${token}.${signature}`)}`));
}
