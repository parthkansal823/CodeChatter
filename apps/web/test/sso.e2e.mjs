/**
 * Single sign-on in a browser: an owner proves a domain, connects a provider and asks everyone for it; people sign in through the provider's own page, from
 * the sign-in form and from a link; what goes wrong is said in plain words; and it's in your preferences. The provider and the DNS are stand-ins
 * (apps/api/test/mock-idp.mjs), so it has an API of its own on :4037, and a small gateway on :8097 that sends the pages to the dev stack and /api to that
 * one. Throwaway people and an organisation. (apps/api/test/sso.e2e.mjs is the server's side: who gets in as whom, and who doesn't.)
 *   node test/sso.e2e.mjs        (from apps/web, with the dev stack running)      SHOTS=dir keeps pictures.
 */
import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { createServer, request as httpRequest } from "node:http";
import { createRequire } from "node:module";
import { connect } from "node:net";
import { fileURLToPath, pathToFileURL } from "node:url";

import { startDns, startIdp } from "../../api/test/mock-idp.mjs";
import { BASE, check, finish, launch, sleep } from "./browser.mjs";

try { process.loadEnvFile(fileURLToPath(new URL("../../../.env", import.meta.url))); }
catch (error) { if (error.code !== "ENOENT") throw error; }
const from = createRequire(new URL("../../api/package.json", import.meta.url));
const load = (name) => import(pathToFileURL(from.resolve(name)).href);
const [{ createDb, schema }, { hashPassword }, { eq, inArray, like }] = await Promise.all([load("@codechatter/db"), load("@codechatter/auth"), load("drizzle-orm")]);
const STORE = new URL("../../../node_modules/.pnpm/", import.meta.url);
const AXE = readFileSync(new URL(`${readdirSync(STORE).find((name) => name.startsWith("axe-core@"))}/node_modules/axe-core/axe.min.js`, STORE), "utf8");

const API_PORT = 4037;
const SITE = "http://localhost:8097";
const PASSWORD = "a-long-password-1";
const tag = `ssow-${randomBytes(4).toString("hex")}`;
const DOMAIN = `${tag}.example`;
const name = `Example ${tag}`;
const idp = await startIdp();
const dns = await startDns();
const child = spawn(process.execPath, ["--enable-source-maps", "--env-file-if-exists=../../.env", "dist/main.js"], {
  cwd: fileURLToPath(new URL("../../api", import.meta.url)),
  env: { ...process.env, API_PORT: String(API_PORT), LOG_LEVEL: "warn", NODE_ENV: "test", APP_URL: SITE, SSO_PRIVATE_HOSTS: idp.host, SSO_DNS_SERVER: dns.address, SMTP_HOST: "localhost", SMTP_PORT: "1025", SMTP_USER: "", SMTP_PASS: "" },
  stdio: ["ignore", "ignore", "ignore"],
});
const pages = new URL(BASE);
const gateway = createServer((req, res) => {
  const ours = req.url.startsWith("/api/");
  const on = httpRequest({ host: ours ? "127.0.0.1" : pages.hostname, port: ours ? API_PORT : pages.port || 80, path: req.url, method: req.method, headers: { ...req.headers, ...(ours ? { "x-forwarded-for": `203.0.113.${1 + Math.floor(Math.random() * 250)}` } : { host: pages.host }) } }, (answer) => {
    res.writeHead(answer.statusCode, answer.headers);
    answer.pipe(res);
  });
  on.on("error", () => res.destroy());
  res.on("close", () => on.destroy());
  req.pipe(on);
});
// The dev server's own socket: without it a page in development never comes alive.
gateway.on("upgrade", (req, socket, head) => {
  const on = connect(Number(pages.port || 80), pages.hostname, () => {
    on.write(`${req.method} ${req.url} HTTP/1.1\r\n${Object.entries({ ...req.headers, host: pages.host, origin: BASE }).map(([key, text]) => `${key}: ${text}`).join("\r\n")}\r\n\r\n`);
    on.write(head);
    socket.pipe(on).pipe(socket);
  });
  for (const [one, two] of [[on, socket], [socket, on]]) one.on("error", () => two.destroy()).on("close", () => two.destroy());
});
await new Promise((resolve) => gateway.listen(8097, resolve));

const { db, close } = createDb(process.env.DATABASE_URL, { max: 2 });
const { account, auditEvents, member, organization, user } = schema;
async function person(called, email) {
  const id = randomUUID();
  await db.insert(user).values({ id, name: called, email, emailVerified: true, createdAt: new Date(), updatedAt: new Date() });
  await db.insert(account).values({ id: randomUUID(), accountId: id, providerId: "credential", userId: id, password: await hashPassword(PASSWORD), createdAt: new Date(), updatedAt: new Date() });
  return id;
}
let browser;
let errors = [];
const visitor = async (options = {}) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, ...options });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  page.on("pageerror", (error) => errors.push(error.message.split("\n")[0]));
  return { context, page };
};
const signIn = async (page, email) => {
  await page.goto(`${SITE}/sign-in`);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
};
const shot = async (page, called) => process.env.SHOTS && (await sleep(600), page.screenshot({ path: `${process.env.SHOTS}/sso-${called}.png`, fullPage: true }));
const audit = async (page, called) => {
  await sleep(500);
  await page.evaluate(AXE);
  const found = await page.evaluate(async () => (await window.axe.run({ include: [document], exclude: [["nextjs-portal"]].filter(([one]) => document.querySelector(one)) }, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] }, resultTypes: ["violations"] })).violations.map((rule) => `${rule.id}: ${rule.nodes[0].html.slice(0, 140)}`));
  check(`${called} is accessible`, found.length === 0, found.join(" | "));
};

try {
  for (let tries = 0; !(await fetch(`http://127.0.0.1:${API_PORT}/api/healthz`).then(() => true, () => false)); tries += 1) {
    if (child.exitCode !== null || tries > 240) throw new Error("The API didn't start.");
    await sleep(250);
  }
  ({ browser, errors } = await launch());
  const [ownerId, ashaId] = await Promise.all([person("Olga Owner", `${tag}-owner@owners.example`), person("Asha Rao", `asha@${DOMAIN}`)]);
  idp.people = {
    olga: { name: "Olga at work", email: `olga@${DOMAIN}`, email_verified: true },
    nadia: { name: "Nadia New", email: `nadia@${DOMAIN}`, email_verified: true },
    asha: { name: "Asha Rao", email: `asha@${DOMAIN}`, email_verified: true },
    guest: { name: "Gita Guest", email: `gita@elsewhere-${tag}.example`, email_verified: true },
  };

  // The owner sets it up.
  const { page: a, context: ownerContext } = await visitor();
  await signIn(a, `${tag}-owner@owners.example`);
  await a.waitForURL(/\/dashboard/);
  const api = async (method, path, data) => (await ownerContext.request.fetch(`${SITE}${path}`, { method, headers: { origin: SITE }, ...(data && { data }) })).json().catch(() => null);
  const org = (await api("POST", "/api/auth/organization/create", { name, slug: tag })).id;
  await api("POST", "/api/auth/organization/set-active", { organizationId: org });
  await db.insert(member).values({ id: randomUUID(), organizationId: org, userId: ashaId, role: "member", createdAt: new Date() });
  await a.goto(`${SITE}/settings`);
  await a.getByRole("link", { name: "Open single sign-on" }).click();
  await a.getByText("Not in use yet").waitFor();
  check("an owner finds it in Settings, and it says nothing has changed yet", await a.getByText("Nothing changes for anyone until both are done.").isVisible());
  const directory = a.getByRole("region", { name: "Your company directory (optional)" });
  check("the company directory waits for a domain", await directory.getByRole("button", { name: "Connect your directory" }).isDisabled() && await directory.getByText(/Prove one of your domains first/).isVisible());
  await a.getByLabel("Domain", { exact: true }).fill("acme");
  await a.getByRole("button", { name: "Add domain" }).click();
  check("something that isn't a domain is said beside it", await a.getByText("Write a domain, such as example.com.").isVisible());
  await a.getByLabel("Domain", { exact: true }).fill(`olga@${DOMAIN}`);
  await a.getByRole("button", { name: "Add domain" }).click();
  const domain = a.getByRole("listitem", { name: DOMAIN });
  await domain.waitFor();
  const [record, value] = [await domain.getByLabel("Name", { exact: true }).inputValue(), await domain.getByLabel("Value", { exact: true }).inputValue()];
  await domain.getByRole("button", { name: "Check" }).click();
  await domain.getByText(/There's no record at/).waitFor();
  check("the record to add is shown, and checking says it isn't there yet", record === `_codechatter.${DOMAIN}` && value.startsWith("codechatter-domain="), `${record} ${value}`);
  await shot(a, "domain");
  dns.records[record] = [value];
  await domain.getByRole("button", { name: "Check" }).click();
  await domain.getByText("Proved").waitFor();
  check("with the record there, the domain is proved", await a.getByText("Connect your provider next.").isVisible());

  check("the address to give the provider is there to copy", (await a.getByLabel(/Redirect address/).inputValue()) === `${SITE}/api/auth/sso/callback/sso-${org}`);
  await a.getByLabel("Issuer address").fill(idp.issuer);
  await a.getByLabel("Client ID").fill(idp.clientId);
  await a.getByRole("button", { name: "Connect provider" }).click();
  check("a missing secret is said beside it", await a.getByText("Enter the client secret.").isVisible());
  await a.getByLabel("Client secret").fill(idp.clientSecret);
  await a.getByLabel("Issuer address").fill("https://10.0.0.9");
  await a.getByRole("button", { name: "Connect provider" }).click();
  await a.getByText(/isn't on the public internet/).waitFor();
  check("a provider that can't be used is refused, with why", true);
  await a.getByLabel("Issuer address").fill(idp.issuer);
  await a.getByRole("button", { name: "Connect provider" }).click();
  await a.getByText("In use", { exact: true }).waitFor();
  check("then it's connected, the secret isn't in the page, and there's a link to it", !(await a.content()).includes(idp.clientSecret) && (await a.getByLabel("Sign-in link", { exact: true }).inputValue()) === `${SITE}/sign-in?sso=${DOMAIN}`);
  const only = a.getByRole("switch", { name: "Members sign in this way only" });
  check("it can't be asked of everyone before anyone has got in with it", await only.isDisabled());

  // Someone new, from the sign-in form, by the provider's own page.
  const { page: b } = await visitor();
  await b.goto(`${SITE}/sign-in`);
  await b.getByRole("button", { name: "Single sign-on" }).click();
  check("it asks for the address first", await b.getByText("Enter your work email first, then choose single sign-on.").isVisible());
  await b.getByLabel("Email").fill(`someone@nobody-${tag}.example`);
  await b.getByRole("button", { name: "Single sign-on" }).click();
  await b.getByText(/No organisation here has single sign-on for/).waitFor();
  check("an address with none says so", true);
  await b.getByLabel("Email").fill(`Nadia@${DOMAIN}`);
  await b.getByRole("button", { name: "Single sign-on" }).click();
  await b.getByRole("heading", { name: "Example ID" }).waitFor();
  check("the provider's page opens, with the address filled in", (await b.textContent("p")).toLowerCase() === `nadia@${DOMAIN}`);
  await b.getByRole("link", { name: "Nadia New" }).click();
  await b.waitForURL(/\/dashboard/);
  await b.goto(`${SITE}/settings/preferences`);
  const mine = b.getByRole("region", { name: `${name} single sign-on` });
  await mine.waitFor();
  check("and they're in, with it in their ways to sign in", (await mine.textContent()).includes("Single sign-on, connected") && (await mine.textContent()).includes("last way to sign in") && (await mine.getByRole("button").isDisabled()), await mine.textContent());
  await b.goto(`${SITE}/settings/sso`);
  await b.getByText("For owners").waitFor();
  check("a member can't see how it's set up", !(await b.content()).includes(idp.issuer));

  // From a link, by someone who isn't one of theirs.
  const { page: c } = await visitor({ colorScheme: "dark" });
  await c.goto(`${SITE}/sign-in?sso=${DOMAIN}&returnTo=/settings`);
  await c.getByRole("heading", { name: `Sign in to ${name}` }).waitFor();
  check("a link asks before it goes on, and says whose it is", (await c.getByText(DOMAIN).count()) > 0 && idp.codes.size === 0);
  await audit(c, "that page, in the dark");
  await shot(c, "door-dark");
  await c.getByRole("button", { name: "Continue" }).click();
  await c.getByRole("link", { name: "Gita Guest" }).click();
  await c.getByText("That account's email address isn't one of the organisation's.").waitFor();
  check("someone with another address is told, and can try again", /sso=/.test(c.url()) && (await c.getByRole("button", { name: "Continue" }).isVisible()));
  await c.getByRole("button", { name: "Continue" }).click();
  await c.getByRole("link", { name: "Asha Rao" }).click();
  await c.waitForURL(/\/settings$/);
  check("the right one lands where the link was going", true);
  await c.goto(`${SITE}/sign-in?error=%3Cscript%3E&error_description=Call%20555-0100`);
  await c.goto(`${SITE}/sign-in?sso=nobody-${tag}.example`);
  await c.getByText(/No organisation here has single sign-on for/).waitFor();
  const { page: d } = await visitor();
  await d.goto(`${SITE}/sign-in?error=%3Cb%3E&error_description=Call%20555-0100`);
  await d.getByText("Couldn't sign you in. Try again.").waitFor();
  check("words someone put in a link aren't shown", !(await d.locator("body").innerText()).includes("555-0100"));

  // Asked of everyone.
  const { page: e, context: ashaContext } = await visitor();
  await signIn(e, `asha@${DOMAIN}`);
  await e.waitForURL(/\/dashboard/);
  await a.reload();
  await a.getByText(/2 of 3 members have signed in with it\./).waitFor();
  check("the owner sees how many use it, and who can't", await a.getByText(/1 member has an address somewhere else/).isVisible());
  await audit(a, "the settings page");
  await shot(a, "settings");
  await only.click();
  await a.getByRole("alertdialog").getByText(/are signed out now/).waitFor();
  await shot(a, "ask");
  await a.getByRole("button", { name: "Ask for it" }).click();
  await a.getByText("Members now sign in with it").waitFor();
  check("asking everyone signs out who came in with a password, and not the owner", (await ashaContext.request.get(`${SITE}/api/me`)).status() === 401 && (await only.isChecked()));
  await signIn(e, `asha@${DOMAIN}`);
  await e.getByText("Your organisation asks its members to sign in with single sign-on.").waitFor();
  await shot(e, "required");
  await e.getByRole("button", { name: "Single sign-on" }).click();
  await e.getByRole("link", { name: "Asha Rao" }).click();
  await e.waitForURL(/\/dashboard/);
  await e.goto(`${SITE}/settings/preferences`);
  const hers = e.getByRole("region", { name: `${name} single sign-on` });
  await hers.getByText("Your organisation asks its members to sign in this way.").waitFor();
  check("a password says to use it, it works, and it can't be disconnected", await hers.getByRole("button", { name: `Disconnect ${name}` }).isDisabled());
  await d.goto(`${SITE}/sign-up`);
  await d.getByLabel("Name").fill("Ravi");
  await d.getByLabel("Email").fill(`ravi@${DOMAIN}`);
  await d.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await d.getByRole("button", { name: "Create account" }).click();
  await d.getByRole("heading", { name: `Sign in to ${name}` }).waitFor();
  check("making an account with an address there goes on to it", true);

  // The company directory: it adds and takes people out by itself. Its requests are sent from here, as Okta and Entra ID send them.
  await directory.getByRole("button", { name: "Connect your directory" }).click();
  const token = await directory.getByLabel(/^Token/).inputValue();
  const scim = async (method, path, data) => {
    const answer = await fetch(`http://127.0.0.1:${API_PORT}/api/scim/v2${path}`, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/scim+json" }, ...(data && { body: JSON.stringify(data) }) });
    return answer.json().catch(() => null);
  };
  const theirs = (called, email) => ({ schemas: ["urn:ietf:params:scim:schemas:core:2.0:User"], userName: email, displayName: called, emails: [{ value: email, primary: true }], active: true });
  const off = { schemas: ["urn:ietf:params:scim:api:messages:2.0:PatchOp"], Operations: [{ op: "Replace", path: "active", value: "False" }] };
  check("connecting it gives an address and a token to copy", token.startsWith("ccscim_") && (await directory.getByLabel(/^Address/).inputValue()) === `${SITE}/api/scim/v2` && await directory.getByText("Copy the token now").isVisible());
  await shot(a, "directory-token");
  await a.reload();
  await directory.getByText("Waiting for your directory").waitFor();
  check("the token isn't shown again", (await directory.getByLabel(/^Token/).count()) === 0 && await directory.getByText(new RegExp(`Ends in ${token.slice(-4)}\\. Made .* by Olga Owner\\.`)).isVisible());
  const devi = await scim("POST", "/Users", theirs("Devi Das", `devi@${DOMAIN}`));
  const herself = await scim("POST", "/Users", theirs("Asha Rao", `asha@${DOMAIN}`));
  await scim("POST", "/Groups", { schemas: ["urn:ietf:params:scim:schemas:core:2.0:Group"], displayName: "Platform team", members: [{ value: devi.id }] });
  await scim("POST", "/Users", theirs("Gita Guest", `gita@elsewhere-${tag}.example`));
  await a.reload();
  await directory.getByText(/It looks after 2 members/).waitFor();
  check("the owner sees what it did, and what it couldn't", await directory.getByText(/isn't at a domain this organisation has proved/).isVisible() && await directory.getByText(/Last heard from/).isVisible());
  await directory.getByLabel("Who the admins are").click();
  await a.getByRole("option", { name: "Platform team (1)" }).click();
  await a.getByRole("alertdialog").getByText(/1 person in it becomes an admin now/).waitFor();
  await shot(a, "directory-admins");
  await a.getByRole("button", { name: "Use this group" }).click();
  await a.getByText("Saved", { exact: true }).waitFor();
  const roles = await db.select({ email: user.email, role: member.role }).from(member).innerJoin(user, eq(user.id, member.userId)).where(eq(member.organizationId, org));
  const roleOf = (email) => roles.find((one) => one.email === `${email}@${DOMAIN}`)?.role;
  const shown = await directory.getByLabel("Who the admins are").innerText();
  check("choosing its group makes the people in it admins", roleOf("devi") === "admin" && roleOf("asha") === "member" && shown.includes("Platform team"), `${roleOf("devi")} ${roleOf("asha")} ${shown}`);
  await e.goto(`${SITE}/dashboard`);
  await scim("PATCH", `/Users/${herself.id}`, off);
  await e.goto(`${SITE}/dashboard`);
  await e.waitForURL(/\/sign-in/);
  await e.goto(`${SITE}/sign-in`);
  await e.getByLabel("Email").fill(`asha@${DOMAIN}`);
  await e.getByRole("button", { name: "Single sign-on" }).click();
  await e.getByRole("link", { name: "Asha Rao" }).click();
  await e.getByText(/has taken you out of CodeChatter/).waitFor();
  check("someone it takes out is signed out, and told why they can't come back", (await ashaContext.request.get(`${SITE}/api/me`)).status() === 401, await e.locator("main").innerText());
  await shot(e, "taken-out");
  await a.reload();
  await directory.getByText(/It looks after 1 member and has taken 1 person out/).waitFor();
  await audit(a, "the company directory");
  await shot(a, "directory");
  await a.evaluate(() => localStorage.setItem("theme", "dark"));
  await a.reload();
  await directory.getByText(/It looks after 1 member/).waitFor();
  await audit(a, "the company directory in the dark");
  await shot(a, "directory-dark");
  await a.evaluate(() => localStorage.removeItem("theme"));
  await a.reload();
  await directory.getByText(/It looks after 1 member/).waitFor();

  // A phone, then turning it off.
  await a.setViewportSize({ width: 390, height: 844 });
  await sleep(400);
  const wide = await a.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  const small = await a.locator("main button, main [role=switch]").evaluateAll((all) => all.filter((one) => one.offsetParent && one.getBoundingClientRect().height < 24 && one.getAttribute("role") !== "switch").map((one) => one.textContent));
  check("on a phone nothing runs off the side, and buttons can be pressed", wide <= 0 && small.length === 0, `${wide} ${small}`);
  await shot(a, "phone");
  await a.setViewportSize({ width: 1280, height: 900 });
  await directory.getByRole("button", { name: "Replace token…" }).click();
  await a.getByRole("alertdialog").getByRole("button", { name: "Replace token" }).click();
  await directory.getByText("Copy the token now").waitFor();
  check("the token can be replaced, and the old one stops", (await directory.getByLabel(/^Token/).inputValue()) !== token && (await scim("GET", "/Users")).status === "401");
  await directory.getByRole("button", { name: "Disconnect directory…" }).click();
  await a.getByRole("alertdialog").getByRole("button", { name: "Disconnect" }).click();
  await directory.getByRole("button", { name: "Connect your directory" }).waitFor();
  check("disconnecting it leaves the people it added", (await db.select().from(member).where(eq(member.organizationId, org))).length === roles.length - 1);
  await a.getByRole("button", { name: "Disconnect…" }).click();
  const sure = a.getByRole("alertdialog");
  check("disconnecting says who'd have no way in", /1 person has no other way to sign in/.test(await sure.textContent()), await sure.textContent());
  await sure.getByRole("button", { name: "Disconnect" }).click();
  await a.getByText("Your domain is proved. Connect your provider next.").waitFor();
  check("and it's off, for everyone who was in through it", (await ashaContext.request.get(`${SITE}/api/me`)).status() === 401 && (await (await ownerContext.request.get(`${SITE}/api/me`)).json()).user.id === ownerId);

  // Joining without an invitation. Someone who has been here a while opens a link sent to their address; someone new is in at once.
  await a.goto(`${SITE}/settings/members`);
  await a.getByRole("region", { name: "Invite people" }).getByRole("link", { name: "Single sign-on" }).click();
  const opening = domain.getByRole("switch", { name: "Let people here join without an invitation" });
  check("the members page says where to let people join by themselves, and it's off", !(await opening.isChecked()));
  await opening.click();
  await a.getByText(`People at ${DOMAIN} can join`).waitFor();
  await a.reload();
  await opening.waitFor();
  check("the owner turns it on, and it's kept", await opening.isChecked());
  await audit(a, "a domain that's open");
  await shot(a, "open");
  const [jayaId] = [await person("Jaya Joshi", `jaya@${DOMAIN}`), await person("Mira Mehta", `mira@${DOMAIN}`)];
  await db.update(user).set({ createdAt: new Date(Date.now() - 3 * 86_400_000) }).where(eq(user.id, jayaId));
  const { page: j, context: jayaContext } = await visitor({ viewport: { width: 390, height: 844 } });
  await signIn(j, `jaya@${DOMAIN}`);
  await j.waitForURL(/\/dashboard/);
  const card = j.getByRole("region", { name: `Join ${name}` });
  await card.waitFor();
  const over = await j.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check("someone with an address there is offered it on their Rooms page, on a phone too", over <= 0 && (await card.innerText()).includes(DOMAIN), `${over}`);
  await audit(j, "the offer to join");
  await shot(j, "offer-phone");
  await card.getByRole("button", { name: "Join" }).click();
  await j.getByText(`Open the link we sent to jaya@${DOMAIN}`).waitFor();
  await shot(j, "offer-sent");
  let link = null;
  for (let tries = 0; !link && tries < 40; tries += 1, await sleep(250)) {
    const [mail] = (await (await fetch(`http://localhost:8025/api/v1/search?query=${encodeURIComponent(`to:"jaya@${DOMAIN}"`)}`)).json()).messages ?? [];
    if (mail) link = /https?:\S+\/join-organisation\?token=[\w-]+/.exec((await (await fetch(`http://localhost:8025/api/v1/message/${mail.ID}`)).json()).Text)?.[0];
  }
  const { page: k } = await visitor();
  await k.goto(link);
  await k.waitForURL(/\/sign-in\?returnTo=/);
  await k.getByLabel("Email").fill(`jaya@${DOMAIN}`);
  await k.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await k.getByRole("button", { name: "Sign in", exact: true }).click();
  await k.getByRole("heading", { name: "Join your organisation" }).waitFor();
  const memberships = async (id) => (await db.select().from(member).where(eq(member.userId, id))).filter((one) => one.organizationId === org).length;
  check("the link asks them to sign in first, comes back, and does nothing until they press Join", (await memberships(jayaId)) === 0 && await k.getByText(`jaya@${DOMAIN}`).isVisible());
  await audit(k, "the page the link opens");
  await shot(k, "link");
  await k.getByRole("button", { name: "Join", exact: true }).click();
  await k.waitForURL(/\/dashboard/);
  await k.getByRole("button", { name: new RegExp(name) }).first().waitFor();
  check("then they're in, and looking at it", (await memberships(jayaId)) === 1 && (await k.getByRole("region", { name: `Join ${name}` }).count()) === 0);
  await k.goto(link);
  await k.getByRole("button", { name: "Join", exact: true }).click();
  await k.getByText(/has been used already/).waitFor();
  check("the link works once, and says so", true);
  await jayaContext.close();

  const { page: m, context: miraContext } = await visitor();
  await signIn(m, `mira@${DOMAIN}`);
  const invite = m.getByRole("region", { name: `Join ${name}` });
  await invite.waitFor();
  await invite.getByRole("button", { name: "Not now" }).click();
  await invite.waitFor({ state: "detached" });
  await m.reload();
  await m.getByRole("heading", { name: "Rooms", exact: true }).waitFor();
  await sleep(800);
  check("\"Not now\" puts it away, for good", (await invite.count()) === 0);
  await m.evaluate(() => { localStorage.removeItem("cc:not-joining"); localStorage.setItem("theme", "dark"); });
  await m.reload();
  await invite.waitFor();
  await audit(m, "the offer in the dark");
  await shot(m, "offer-dark");
  await invite.getByRole("button", { name: "Join" }).click();
  await m.getByRole("button", { name: new RegExp(name) }).first().waitFor();
  check("someone who has just signed up is in at once", (await (await miraContext.request.get(`${SITE}/api/me`)).json()).session.activeOrganizationId === org);
  await opening.click();
  await a.getByText(`People at ${DOMAIN} need an invitation`).waitFor();
  check("the owner can close it again", !(await opening.isChecked()));
  check("no page had an error", errors.length === 0, errors.join(" | "));
} catch (error) {
  check("the suite ran to the end", false, `${error.message?.split("\n")[0]} at ${/sso\.e2e\.mjs:\d+/.exec(error.stack ?? "")?.[0]}`);
  if (process.env.SHOTS) for (const [n, page] of (browser?.contexts() ?? []).flatMap((one) => one.pages()).entries()) await page.screenshot({ path: `${process.env.SHOTS}/sso-stuck-${n}.png` }).catch(() => {});
} finally {
  await browser?.close();
  await db.delete(organization).where(eq(organization.slug, tag));
  const ids = (await db.select({ id: user.id }).from(user).where(like(user.email, `%${tag}%`))).map((one) => one.id);
  if (ids.length) {
    await db.delete(auditEvents).where(inArray(auditEvents.actorId, ids));
    await db.delete(organization).where(inArray(organization.slug, ids.map((id) => `u-${id}`)));
    await db.delete(user).where(inArray(user.id, ids));
  }
  child.kill();
  gateway.closeAllConnections();
  gateway.close();
  idp.close();
  dns.close();
  await close();
}
finish();
