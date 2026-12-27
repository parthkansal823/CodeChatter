/** Settings, Export: an owner is told what comes, downloads the real zip and sees it finish; how a page says each way it can go wrong; and an admin and someone's personal workspace. A disposable organisation and rooms. */
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { unzip } from "../lib/zip.ts";
import { BASE, PASSWORD, check, finish, launch, sleep } from "./browser.mjs";

const stamp = Date.now().toString(36);
let browser;
let errors = [];
let orgId = null;
let owner;
let other;
let page;
const made = [];

async function person(email) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
  const call = async (method, path, data) => {
    const response = await context.request.fetch(`${BASE}${path}`, { method, headers: { origin: BASE }, ...(data !== undefined && { data }) });
    return { status: response.status(), body: await response.json().catch(() => null) };
  };
  const signedIn = await call("POST", "/api/auth/sign-in/email", { email, password: PASSWORD });
  if (signedIn.status !== 200) throw new Error(`Couldn't sign in ${email}: ${signedIn.status}`);
  return { context, call, id: signedIn.body.user.id };
}
const room = async (who, name) => {
  const { body } = await who.call("POST", "/api/rooms", { name, description: "", templateId: "python", visibility: "private", joinPolicy: "invite" });
  made.push([who, body.id]);
  return body.id;
};

try {
  ({ browser, errors } = await launch());
  owner = await person("test1@codechatter.local");
  other = await person("test2@codechatter.local");
  orgId = (await owner.call("POST", "/api/auth/organization/create", { name: `Export team ${stamp}`, slug: `e2e-export-${stamp}` })).body.id;
  await owner.call("POST", "/api/auth/organization/set-active", { organizationId: orgId });
  const invited = await owner.call("POST", "/api/auth/organization/invite-member", { email: "test2@codechatter.local", role: "admin", organizationId: orgId });
  const joined = await other.call("POST", "/api/auth/organization/accept-invitation", { invitationId: invited.body?.id });
  if (joined.status !== 200) throw new Error(`test2 didn't join: ${invited.status} ${joined.status} ${JSON.stringify(joined.body)}`);
  await other.call("POST", "/api/auth/organization/set-active", { organizationId: orgId });
  const mine = await room(owner, "Payments");
  const theirs = await room(other, "Board only");

  page = await owner.context.newPage();
  page.setDefaultTimeout(20_000);
  page.on("pageerror", (error) => errors.push(error.message.split("\n")[0]));
  await page.goto(`${BASE}/settings`);
  await page.getByRole("link", { name: "Open export" }).click();
  await page.waitForURL("**/settings/export");
  await page.getByRole("heading", { level: 1, name: "Export" }).waitFor();
  await page.getByText("You can open 1 of its 2 rooms.", { exact: false }).waitFor();
  check("the page says which rooms come in full, before anything is asked for", await page.getByText("The other one comes by name only, as you aren't in it.", { exact: false }).isVisible());
  check("and what's in it and what isn't", (await page.getByRole("heading", { name: "What's in it" }).isVisible()) && (await page.getByText("Rooms you can't open.").isVisible()));

  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Export as a zip" }).click()]);
  const { entries } = await unzip(new Uint8Array(await readFile(await download.path())));
  const names = entries.map((entry) => entry.path);
  check("the browser saves a zip named after the organisation", new RegExp(`^e2e-export-${stamp}-\\d{4}-\\d\\d-\\d\\d\\.zip$`).test(download.suggestedFilename()), download.suggestedFilename());
  check("with the room's files, and the other room's name", names.some((name) => name.startsWith(`rooms/${mine} Payments/files/`) && name.endsWith(".py")) && names.filter((name) => name.startsWith(`rooms/${theirs}`)).join() === `rooms/${theirs} Board only/room.json` && names.includes("README.txt"), names.join(", "));
  await page.getByRole("status").filter({ hasText: "Exported" }).waitFor();
  check("the page says it's done, and what came", await page.getByText("1 room in full, 1 by name only", { exact: false }).isVisible());
  check("and that it was from this page still", page.url().endsWith("/settings/export"));

  // The states a small organisation goes through too fast to see, with the API's answers stood in for.
  let state = { state: "ready", rooms: 12, done: 0, closed: 0, incomplete: 0, bytes: 0 };
  const id = "11111111-1111-4111-8111-111111111111";
  await page.route("**/export", (route) => (route.request().method() === "POST" ? route.fulfill({ status: 201, json: { id } }) : route.fallback()));
  await page.route(`**/export/${id}`, (route) => route.fulfill({ json: state }));
  await page.route(`**/export/${id}/zip`, (route) => route.abort());
  await page.getByRole("button", { name: "Export again" }).click();
  await page.getByText("Waiting for your browser to start the download…").waitFor();
  check("it waits for the browser, and can be started by hand", await page.getByRole("button", { name: "Start the download by hand" }).isVisible());
  state = { ...state, state: "running", done: 4, closed: 1, bytes: 48_300_000 };
  await page.getByText("Room 5 of 12").waitFor();
  check("then says which room it's at", (await page.getByRole("progressbar", { name: "Rooms exported" }).getAttribute("aria-valuenow")) === "4" && (await page.getByText("48.3 MB so far").isVisible()));
  for (const [width, scheme] of [[1440, "light"], [1440, "dark"], [390, "light"], [390, "dark"]]) {
    await page.setViewportSize({ width, height: 1000 });
    await page.emulateMedia({ colorScheme: scheme });
    await sleep(400);
    check(`the page fits ${width}px, ${scheme}`, !(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)));
    await page.screenshot({ path: join(tmpdir(), `org-export-${width}-${scheme}.png`), fullPage: true });
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  state = { ...state, state: "done", done: 12, incomplete: 2 };
  await page.getByText("Exported, with something missing").waitFor();
  check("it says when some rooms couldn't be read whole", await page.getByText("2 rooms have something in them that couldn't be read.", { exact: false }).isVisible());
  await page.screenshot({ path: join(tmpdir(), "org-export-incomplete-dark.png") });
  for (const [ended, words] of [["stopped", "The download stopped before the end"], ["failed", "The export failed part of the way"]]) {
    // Another export: its progress is read afresh.
    const next = `22222222-2222-4222-8222-22222222222${ended === "stopped" ? 1 : 2}`;
    await page.unroute("**/export");
    await page.route("**/export", (route) => (route.request().method() === "POST" ? route.fulfill({ status: 201, json: { id: next } }) : route.fallback()));
    await page.route(`**/export/${next}`, (route) => route.fulfill({ json: { ...state, state: ended } }));
    await page.route(`**/export/${next}/zip`, (route) => route.abort());
    await page.getByRole("button", { name: "Export again" }).click();
    await page.getByRole("alert").filter({ hasText: words }).waitFor();
    check(`a download that ${ended} isn't called done, and what was saved is no use`, await page.getByText("What was saved can't be opened", { exact: false }).isVisible());
  }
  await page.unroute("**/export");
  await page.route("**/export", (route) => (route.request().method() === "POST" ? route.fulfill({ status: 429, json: { detail: "That's a lot of exports. Try again in 12 minutes." } }) : route.fallback()));
  await page.getByRole("button", { name: "Export again" }).click();
  await page.getByText("That's a lot of exports. Try again in 12 minutes.").waitFor();
  check("too many are refused on the page, in words", true);

  const theirPage = await other.context.newPage();
  await theirPage.goto(`${BASE}/settings`);
  await theirPage.getByRole("link", { name: "Open policies" }).waitFor();
  check("an admin's settings don't have it", (await theirPage.getByRole("link", { name: "Open export" }).count()) === 0);
  await theirPage.goto(`${BASE}/settings/export`);
  await theirPage.getByText("Only the organisation's owners can export it.", { exact: false }).waitFor();
  check("and its page says whose it is", (await theirPage.getByRole("button", { name: "Export as a zip" }).count()) === 0);
  check("no page errors", errors.length === 0, errors.join(" | "));
} catch (error) {
  check("ran to the end", false, error.message);
  await page?.screenshot({ path: join(tmpdir(), "org-export-failure.png") }).catch(() => {});
} finally {
  for (const [who, id] of made) await who.call("DELETE", `/api/rooms/${id}`);
  if (orgId) check("the organisation is removed", (await owner.call("POST", "/api/auth/organization/delete", { organizationId: orgId })).status === 200);
  await browser?.close();
}
finish();
