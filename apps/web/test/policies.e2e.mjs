/** The Policies page and what a rule looks like to people: the owner tightens the rules, a guest is told why they can't open the room, and the room's AI and installs say they're off. A disposable organisation and room. */
import { tmpdir } from "node:os";
import { join } from "node:path";

import { BASE, PASSWORD, check, finish, launch, openApp } from "./browser.mjs";

const stamp = Date.now().toString(36);
const name = `Policy team ${stamp}`;
let browser;
let errors = [];
let orgId = null;
let owner = null;

async function person(email) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const signedIn = await context.request.post(`${BASE}/api/auth/sign-in/email`, { headers: { origin: BASE }, data: { email, password: PASSWORD } });
  if (!signedIn.ok()) throw new Error(`sign-in ${email}: ${signedIn.status()}`);
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  page.on("pageerror", (error) => errors.push(error.message.split("\n")[0]));
  const api = async (method, path, data) => {
    const response = await context.request.fetch(`${BASE}${path}`, { method, headers: { origin: BASE }, ...(data !== undefined && { data }) });
    return { status: response.status(), body: await response.json().catch(() => null) };
  };
  return { context, page, api };
}

try {
  ({ browser, errors } = await launch());
  owner = await person("test1@codechatter.local");
  const guest = await person("test2@codechatter.local");
  const a = owner.page;
  const b = guest.page;

  orgId = (await owner.api("POST", "/api/auth/organization/create", { name, slug: `e2e-policies-${stamp}` })).body.id;
  await owner.api("POST", "/api/auth/organization/set-active", { organizationId: orgId });
  const room = (await owner.api("POST", "/api/rooms", { name: "Policy room", description: "", templateId: "blank", visibility: "private", joinPolicy: "invite" })).body;
  await guest.api("POST", "/api/rooms/join", { code: room.id, inviteToken: room.inviteToken });

  await b.goto(`${BASE}/settings/policies`);
  check("someone who isn't an admin of an organisation's team sees only their own", !(await b.getByText(name).count()));

  await a.goto(`${BASE}/settings`);
  await a.getByRole("link", { name: "Open policies" }).click();
  await a.getByRole("heading", { level: 1, name: "Policies" }).waitFor();
  const rule = (label) => a.getByRole("switch", { name: label, exact: true });
  await rule("AI").waitFor();
  const save = a.getByRole("button", { name: "Save changes" });
  check("nothing to save until something changes", await save.isDisabled());
  for (const [width, scheme] of [[1440, "light"], [390, "dark"]]) {
    await a.setViewportSize({ width, height: 1000 });
    await a.emulateMedia({ colorScheme: scheme });
    check(`the page fits ${width}px`, !(await a.evaluate(() => document.documentElement.scrollWidth > innerWidth)));
    await a.screenshot({ path: join(tmpdir(), `policies-${width}-${scheme}.png`) });
  }
  await a.setViewportSize({ width: 1440, height: 1000 });
  await a.emulateMedia({ colorScheme: "light" });

  await rule("Require two-factor sign-in").click();
  await a.getByText("1 member without it can't open rooms until they turn it on.").waitFor();
  await save.click();
  await a.getByRole("alert").getByText("Turn on two-factor sign-in for your own account first", { exact: false }).waitFor();
  check("it says who a rule would touch, and won't lock its admin out", true);
  await a.getByRole("button", { name: "Discard" }).click();
  check("Discard puts it back", !(await rule("Require two-factor sign-in").isChecked()) && (await save.isDisabled()));

  const chat = a.getByRole("combobox", { name: "Chat" });
  await chat.click();
  await a.getByRole("option", { name: "90 days" }).click();
  await a.getByText("Older messages are deleted for good, starting a day after you save.").waitFor();
  check("how long chat is kept can be set, saying what goes", (await chat.innerText()) === "90 days" && (await a.getByRole("combobox", { name: "Audit log" }).innerText()) === "Keep");

  const idle = a.getByRole("combobox", { name: "Unused rooms" });
  await idle.click();
  await a.getByRole("option", { name: "180 days" }).click();
  await a.getByText("Owners are told 14 days before a room is deleted for good, and opening it keeps it.").waitFor();
  await a.screenshot({ path: join(tmpdir(), "policies-unused.png"), fullPage: true });
  check("so can how long a room may go unused, saying its owners are told first", (await idle.innerText()) === "180 days");

  await rule("People from outside").click();
  await a.getByText("1 person from outside will lose access to rooms they're in.").waitFor();
  await rule("AI").click();
  await rule("Package installs and online services").click();
  await rule("Public rooms").click();
  await save.click();
  await a.getByText("Policies saved").waitFor();
  await a.getByText("Last changed by", { exact: false }).waitFor();
  await a.reload();
  await rule("AI").waitFor();
  check("the rules are kept", !(await rule("AI").isChecked()) && !(await rule("People from outside").isChecked()) && !(await rule("Public rooms").isChecked()) && (await chat.innerText()) === "90 days" && (await idle.innerText()) === "180 days");

  await b.goto(`${BASE}/rooms/${room.id}`);
  await b.getByRole("heading", { name: "You can’t open this room" }).waitFor();
  check("a guest is told why", await b.getByText("This room's organisation only lets its own members in.").isVisible());

  await a.goto(`${BASE}/rooms/${room.id}`);
  await a.getByRole("navigation", { name: "Panels" }).waitFor({ timeout: 60_000 });
  await openApp(a, "AI");
  await a.getByRole("heading", { name: "The AI is off in this room" }).waitFor();
  check("the AI panel says it's the organisation's choice, not a missing setup", !(await a.getByText("Ollama").count()));
  await a.keyboard.press("Control+`");
  await a.getByRole("tab", { name: "Ports", exact: true }).click();
  await a.getByText("The room's organisation doesn't allow them.").waitFor();
  check("package installs aren't offered", !(await a.getByRole("button", { name: "Allow for an hour" }).count()));
  await a.screenshot({ path: join(tmpdir(), "policies-room.png") });
  await a.getByRole("button", { name: "Private room: change who can see it" }).click();
  check("nor making the room public", (await a.getByRole("menuitem", { name: /^Public/ }).getAttribute("aria-disabled")) === "true");
  check("no page errors", errors.length === 0, errors.join(" | "));
} catch (error) {
  check("ran to the end", false, error.message);
  await owner?.page.screenshot({ path: join(tmpdir(), "policies-failure.png") }).catch(() => {});
} finally {
  if (orgId) check("the organisation is removed", (await owner.api("POST", "/api/auth/organization/delete", { organizationId: orgId })).status === 200);
  await browser?.close();
}
finish();
