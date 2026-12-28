// Settings, Security: an organisation of its own with two people who run it. What's worth a look and what to do about it, looking at it with a note, Undo, the
// other one hearing about it in their inbox, a page put on the web being noticed, how the organisation is set up, a phone, and what a member sees. Which
// events there are and who's told: apps/api/test/security-events.e2e.mjs.
//   node test/security.e2e.mjs        (from apps/web, with the dev stack running; SHOTS=<folder> keeps screenshots)
import { createRequire } from "node:module";
import { readdirSync, readFileSync } from "node:fs";

import { createPage, setPublished } from "@codechatter/workspace-model/docs/pages-model";
import { HocuspocusProvider, HocuspocusProviderWebsocket } from "@hocuspocus/provider";
import * as Y from "yjs";

import { BASE, PASSWORD, check, finish, launch, sleep, still } from "./browser.mjs";

const WebSocket = createRequire(new URL("../../collab/package.json", import.meta.url))("ws");
const store = new URL("../../../node_modules/.pnpm/", import.meta.url);
const axe = readFileSync(new URL(`${readdirSync(store).find((name) => name.startsWith("axe-core@"))}/node_modules/axe-core/axe.min.js`, store), "utf8");
const stamp = Date.now().toString(36);
const NAME = `Security team ${stamp}`;

const { browser, errors } = await launch();
const barriers = [];
let owner;
let orgId;
let room;
let agent;
const shot = async (page, name) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true });
  await still(page);
  await page.evaluate(axe);
  const found = await page.evaluate(async () => (await window.axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] }, resultTypes: ["violations"] })).violations.map((rule) => `${rule.id}: ${rule.nodes.slice(0, 3).map((node) => node.target.join(" ")).join(", ")}`));
  barriers.push(...found.map((rule) => `${name}: ${rule}`));
};
const until = async (what, most = 15_000) => {
  for (const stop = Date.now() + most; Date.now() < stop; await sleep(250)) if (await what()) return true;
  return false;
};
async function person(email) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const answer = await context.request.post(`${BASE}/api/auth/sign-in/email`, { headers: { origin: BASE }, data: { email, password: PASSWORD } });
  if (!answer.ok()) throw new Error(`${email} couldn't sign in: ${answer.status()}`);
  const page = await context.newPage();
  page.setDefaultTimeout(30_000);
  page.on("pageerror", (error) => errors.push(`${email}: ${error.message.split("\n")[0]}`));
  const call = async (method, path, data) => {
    const response = await context.request.fetch(`${BASE}${path}`, { method, headers: { origin: BASE }, ...(data !== undefined && { data }) });
    return { status: response.status(), body: await response.json().catch(() => null) };
  };
  return { context, page, call };
}

try {
  owner = await person("test1@codechatter.local");
  const other = await person("test2@codechatter.local");
  orgId = (await owner.call("POST", "/api/auth/organization/create", { name: NAME, slug: `e2e-security-${stamp}` })).body.id;
  await owner.call("POST", "/api/auth/organization/set-active", { organizationId: orgId });
  const page = owner.page;

  // Nothing has happened in it.
  await page.goto(`${BASE}/settings`);
  await page.getByRole("link", { name: /^Open security/ }).or(page.getByRole("main").getByRole("link", { name: /Security.*What's worth a look/s })).first().click();
  await page.getByRole("heading", { name: "Security", level: 1 }).waitFor();
  check("a new organisation has nothing to look at, and says what will be here", await page.getByRole("heading", { name: "Nothing to look at" }).waitFor().then(() => true));
  const setup = page.getByRole("region", { name: "How it's set up" });
  check("it says what a careful company would change, with where to", await setup.getByText("There's only one owner.", { exact: false }).isVisible() && (await setup.getByRole("link", { name: "Require it" }).getAttribute("href")) === "/settings/policies" && await setup.getByText("Single sign-on isn't set up", { exact: false }).isVisible());

  // Some things worth a look.
  const invited = await owner.call("POST", "/api/auth/organization/invite-member", { email: "test2@codechatter.local", role: "admin", organizationId: orgId });
  await other.call("POST", "/api/auth/organization/accept-invitation", { invitationId: invited.body?.id });
  room = (await owner.call("POST", "/api/rooms", { name: "Billing service", description: "", templateId: "blank", visibility: "private", joinPolicy: "invite" })).body.id;
  agent = (await owner.call("POST", "/api/me/agents", { name: `Nod ${stamp}`, access: "run", rooms: [room], days: 7 })).body;
  const key = `ghp_${stamp}${"aB3dE5fG7hJ9kL1mN3pQ5rS7tU9vW1xY3z".slice(0, 36 - stamp.length)}`;
  await fetch(`${BASE}/api/v1/rooms/${room}/messages`, { method: "POST", headers: { authorization: `Bearer ${agent.token}`, "content-type": "application/json" }, body: JSON.stringify({ text: `Use ${key} until Monday` }) });
  const cookie = (await owner.context.cookies()).map(({ name, value }) => `${name}=${value}`).join("; ");
  class CookieSocket extends WebSocket {
    constructor(url, protocols) {
      super(url, protocols, { headers: { cookie, origin: new URL(BASE).origin } });
    }
  }
  const pages = new Y.Doc();
  const socket = new HocuspocusProviderWebsocket({ url: `${BASE.replace(/^http/, "ws")}/collab`, WebSocketPolyfill: CookieSocket });
  const provider = new HocuspocusProvider({ websocketProvider: socket, name: `room:${room}:pages`, document: pages, token: "session" });
  await new Promise((resolve, reject) => {
    setTimeout(() => reject(new Error("the pages didn't open")), 20_000).unref();
    provider.on("synced", resolve);
    provider.attach();
  });
  const id = createPage(pages, { title: "How billing works", createdBy: null });
  setPublished(pages, id, true);

  await page.goto(`${BASE}/settings/security`);
  const list = page.getByRole("list", { name: "To look at" });
  const event = (title) => list.getByRole("listitem", { name: title, exact: true });
  const published = event("A page was published to the web");
  check("a page put on the web is noticed, though it's done in the live document", await until(async () => { if (await published.isVisible()) return true; await page.reload(); await sleep(1_500); return published.isVisible(); }, 25_000));
  const leaked = event("A key or password was written in a room's chat");
  check("a key in a room's chat is the one to look at now", /Look now/.test(await leaked.innerText()) && /in Billing service/.test(await leaked.innerText()) && /Make a new one where it's from/.test(await leaked.innerText()), await leaked.innerText());
  check("and comes first, though others are newer", (await list.getByRole("listitem").first().innerText()).includes("A key or password"));
  check("the key itself is nowhere on the page", !(await page.content()).includes(key.slice(4)));
  const stats = page.getByLabel("Security events");
  check("the numbers at the top say how many wait", /Look now\s*1/.test(await stats.innerText()) && /Worth a look\s*[1-9]/.test(await stats.innerText()), await stats.innerText());
  await published.getByRole("button", { name: "Details" }).click();
  check("details say which page, who, and from where", /How billing works/.test(await published.innerText()) && /test1@codechatter\.local/.test(await published.innerText()), await published.innerText());
  await shot(page, "security-light");

  // Looking at them.
  await leaked.getByRole("button", { name: "Add a note…" }).click();
  await page.getByRole("textbox", { name: "What came of it?" }).fill("Turned the key off, made a new one.");
  await page.getByRole("button", { name: "Save, and looked at it" }).click();
  await leaked.waitFor({ state: "detached" });
  check("one that's looked at goes off the list, and the numbers follow", await until(async () => /Look now\s*0/.test(await stats.innerText())), await stats.innerText());
  await published.getByRole("button", { name: "Looked at it", exact: true }).click();
  await published.waitFor({ state: "detached" });
  await page.getByRole("button", { name: "Undo" }).first().click();
  check("Undo puts it back", await published.waitFor().then(() => true));
  await page.getByRole("radio", { name: "Everything" }).click();
  const done = page.getByRole("list", { name: "Everything" }).getByRole("listitem", { name: "A key or password was written in a room's chat", exact: true });
  await done.waitFor();
  check("Everything still has it, with who looked and the note", /test1 looked at it.*Turned the key off, made a new one\./s.test(await done.innerText()) && (await done.getByRole("button", { name: "Looked at it", exact: true }).count()) === 0, await done.innerText());

  // On to a tool of the company's own. It's paused, so nothing is ever sent.
  await page.getByRole("region", { name: "How it's set up" }).getByRole("link", { name: "Send them on" }).click();
  await page.getByRole("button", { name: "Add webhook" }).first().click();
  const form = page.getByRole("dialog", { name: "Add webhook" });
  await form.getByRole("textbox", { name: "Receiver URL" }).fill("https://example.com/services/collector/raw");
  await form.getByRole("radio", { name: "Security events, for a tool that watches them" }).click();
  check("a security tool gets OCSF unless you say otherwise", /OCSF/.test(await form.getByRole("combobox", { name: "Format" }).innerText()) && (await form.getByRole("checkbox", { name: "room.create" }).count()) === 0);
  await form.getByRole("textbox", { name: "Header name" }).fill("Authorization");
  await form.getByLabel("Header value").fill(`Splunk ${stamp}-token`);
  await form.getByRole("switch", { name: "Active" }).click();
  await shot(page, "webhook-form");
  await form.getByRole("button", { name: "Add webhook" }).click();
  await page.getByRole("dialog", { name: "Save your signing secret" }).getByRole("button", { name: /^(?:Done|Close)/ }).first().click();
  const hook = page.getByRole("region", { name: "https://example.com/services/collector/raw" });
  check("the list says what it gets, how, and which header it has", /Security events\s*OCSF\s*Authorization/.test(await hook.innerText()), await hook.innerText());
  await hook.getByRole("button", { name: "Edit" }).click();
  const edit = page.getByRole("dialog", { name: "Edit webhook" });
  check("the header's value isn't shown again", (await edit.getByLabel("Header value").inputValue()) === "" && /Saved/.test(await edit.getByLabel("Header value").getAttribute("placeholder")) && !(await page.content()).includes(`${stamp}-token`));
  await edit.getByRole("textbox", { name: "Description" }).fill("The security team's Splunk");
  const [patched] = await Promise.all([page.waitForRequest((request) => request.method() === "PATCH"), edit.getByRole("button", { name: "Save changes" }).click()]);
  await edit.waitFor({ state: "detached" });
  check("and stays when something else is changed", !("header" in patched.postDataJSON()) && /Authorization/.test(await hook.innerText()));
  await hook.getByRole("button", { name: "Edit" }).click();
  await edit.getByRole("textbox", { name: "Receiver URL" }).fill("https://example.org/collect");
  await edit.getByRole("button", { name: "Save changes" }).click();
  check("another server needs it entered again", await edit.getByRole("alert").getByText("Enter the header's value again", { exact: false }).waitFor().then(() => true));
  await edit.getByRole("button", { name: "Cancel" }).click();

  // The other one who runs it.
  await other.page.goto(`${BASE}/dashboard`);
  await other.page.getByRole("button", { name: /^Notifications/ }).click();
  const notice = other.page.getByText(`${NAME}: A key or password was written in a room's chat (test1), in Billing service`, { exact: false });
  await notice.waitFor();
  check("the other admin has it in their inbox, in one sentence", true);
  await notice.click();
  await other.page.waitForURL(new RegExp(`/settings/security\\?org=${orgId}`));
  await other.page.getByRole("list", { name: "To look at" }).waitFor();
  check("which opens this organisation's page, whichever they had open", (await other.page.getByText(`What's worth a look in ${NAME}`, { exact: false }).count()) === 1 && (await other.page.getByRole("link", { name: "Set it up" }).count()) === 0);
  await other.page.getByRole("button", { name: /^Looked at all/ }).click();
  check("everything can be looked at in one go", await other.page.getByRole("heading", { name: "Nothing to look at" }).waitFor().then(() => true));

  // On a phone, in the dark.
  await other.page.getByRole("button", { name: "Undo" }).first().click();
  await other.page.getByRole("list", { name: "To look at" }).waitFor();
  await other.page.setViewportSize({ width: 390, height: 844 });
  await other.page.emulateMedia({ colorScheme: "dark" });
  await sleep(500);
  check("on a phone nothing goes off the side", await other.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await shot(other.page, "security-phone-dark");

  // A member.
  const members = (await owner.call("GET", `/api/auth/organization/list-members?organizationId=${orgId}`)).body.members;
  await owner.call("POST", "/api/auth/organization/update-member-role", { memberId: members.find((one) => one.role === "admin").id, role: "member", organizationId: orgId });
  await other.page.reload();
  check("a member is told who it's for", await other.page.getByRole("heading", { name: "For owners and admins" }).waitFor().then(() => true));
  provider.destroy();
  socket.destroy();
  check("nobody is kept out: no accessibility problems", barriers.length === 0, barriers.join(" | "));
  check("no page errors", errors.length === 0, errors.join(" | "));
} catch (error) {
  check("the suite ran to its end", false, error instanceof Error ? error.stack : error);
} finally {
  if (agent?.agent?.id) await owner.call("DELETE", `/api/me/agents/${agent.agent.id}`);
  if (room) await owner.call("DELETE", `/api/rooms/${room}`);
  if (orgId) check("the organisation is removed", (await owner.call("POST", "/api/auth/organization/delete", { organizationId: orgId })).status === 200);
  await browser.close();
}
finish();
