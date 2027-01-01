/**
 * Adding a package from the Dependencies tool, in a disposable room: looking on npm and PyPI, what's said first, one click that installs it, a package
 * that's refused, and who doesn't get to. Real registries and real installs, so it needs the internet and the sandbox.
 */
import { tmpdir } from "node:os";
import { join } from "node:path";

import { BASE, check, finish, launch, openApp, sleep } from "./browser.mjs";

const browser = await launch();
let room = null;
let call;
let page;
try {
  ({ page } = await browser.signIn("test1@codechatter.local"));
  page.setDefaultTimeout(30_000);
  call = (method, path, data) => page.context().request.fetch(`${BASE}${path}`, { method, headers: { origin: BASE }, ...(data && { data }) });
  room = (await (await call("POST", "/api/rooms", { name: "Packages room", description: "", templateId: "python", visibility: "public", joinPolicy: "open" })).json()).id;
  await page.goto(`${BASE}/rooms/${room}`);
  await page.getByRole("tree", { name: "Files" }).waitFor({ timeout: 90_000 });
  await openApp(page, "Dependencies");
  const panel = page.getByRole("region", { name: "Add a package" });
  await panel.waitFor();
  const field = panel.getByRole("textbox");
  const list = panel.getByRole("list", { name: "Packages found" });
  const files = async () => (await page.getByRole("tree", { name: "Files" }).innerText()).split(/\s+/);
  const text = async (name) => {
    await page.getByRole("tree", { name: "Files" }).getByRole("treeitem", { name }).first().click();
    await page.getByRole("tab", { name }).waitFor();
    await sleep(700);
    return page.locator(".monaco-editor .view-lines:visible").first().innerText();
  };

  // PyPI knows a package by its name alone.
  check("a room of Python scripts can have one from PyPI", (await field.getAttribute("placeholder"))?.includes("PyPI"), await field.getAttribute("placeholder"));
  await field.fill("reqeusts");
  await panel.getByText("PyPI has no package called “reqeusts”.").waitFor();
  await panel.getByRole("button", { name: "requests", exact: true }).click();
  const requests = list.getByRole("button", { name: /^requests / });
  await requests.waitFor();
  check("a slip in a name finds the one that was meant", (await field.inputValue()) === "requests");

  await field.fill("humanize");
  await list.getByRole("button", { name: /^humanize / }).click();
  const allow = list.getByRole("button", { name: /^Allow installs and add/ });
  await allow.waitFor();
  check("installs are off, and the button says what it does", await allow.isVisible());
  const version = (await list.getByRole("button", { name: /^humanize / }).innerText()).match(/\d+\.\d[\w.]*/)?.[0];
  await page.screenshot({ path: join(tmpdir(), "packages-light.png") });
  await allow.click();
  const screen = page.locator(".xterm-rows:visible");
  const shows = (wanted, ms = 120_000) => screen.filter({ hasText: wanted }).waitFor({ timeout: ms }).then(() => true, () => false);
  check("one click installs it, in a terminal", await shows(/Successfully installed humanize/), (await screen.innerText().catch(() => "")).slice(-200));
  check("and makes requirements.txt, with its version", (await files()).includes("requirements.txt") && (await text("requirements.txt")).includes(`humanize==${version}`), version);

  // npm, in the same room: a package.json that npm makes.
  await call("PUT", `/api/rooms/${room}/sandbox/installs`);
  await page.getByRole("button", { name: "New file", exact: true }).click();
  await page.getByPlaceholder("name.ext").fill("index.js");
  await page.getByPlaceholder("name.ext").press("Enter");
  const to = panel.getByLabel("To");
  await to.waitFor();
  check("with both languages, it's asked which", (await to.locator("option").allInnerTexts()).join() === "requirements.txt,package.json (new)", (await to.locator("option").allInnerTexts()).join());
  await to.selectOption({ label: "package.json (new)" });
  await field.fill("left-pad");
  await list.getByRole("button", { name: /^left-pad / }).click();
  await list.getByText("Its maker says not to use it any more", { exact: false }).waitFor();
  check("a package its maker gave up says so", true);
  check("how much it's used is shown", /downloads a week/.test(await list.getByRole("button", { name: /^left-pad / }).innerText()));

  await field.fill("crossenv");
  await list.getByRole("button", { name: /^crossenv / }).click();
  await list.getByText("npm took this package down for being harmful", { exact: false }).waitFor();
  check("one that npm took down can't be added", (await list.getByRole("button", { name: /^(Add|Allow) / }).count()) === 0 && (await list.getByRole("button", { name: "Add", exact: true }).count()) === 0);
  await page.emulateMedia({ colorScheme: "dark" });
  await page.screenshot({ path: join(tmpdir(), "packages-dark.png") });
  await page.emulateMedia({ colorScheme: "light" });

  await field.fill("is-odd");
  await list.getByRole("button", { name: /^is-odd / }).click();
  const dev = list.getByRole("button", { name: "Add for development" });
  await dev.waitFor();
  await dev.click();
  check("npm adds another, for development", await shows(/added \d+ packages?/), (await screen.innerText().catch(() => "")).slice(-200));
  await page.getByRole("tree", { name: "Files" }).getByRole("treeitem", { name: "package.json" }).waitFor();
  const manifest = await text("package.json");
  check("package.json has it in the room", manifest.includes("devDependencies") && manifest.includes("is-odd"), manifest.slice(0, 200));
  check("the vulnerability check below finds the new packages by itself", await page.getByRole("region", { name: "Dependencies", exact: true }).getByText(/No known vulnerabilities in \d+ packages|packages?, \d+ with known/).waitFor({ timeout: 40_000 }).then(() => true, () => false));

  // One the project already has, with a known problem: an old version, straight from a terminal.
  const shell = page.getByRole("textbox", { name: "Terminal input" }).or(page.locator(".xterm-helper-textarea:visible")).first();
  await shell.focus();
  await page.keyboard.type("npm install --save-dev lodash@4.17.20\r");
  const update = page.getByRole("button", { name: "Update lodash", exact: true });
  await update.waitFor({ timeout: 90_000 });
  check("a package with a known problem offers its update", true);
  await update.click();
  const newer = list.getByRole("button", { name: /^Update to \d/ });
  await newer.waitFor();
  const wanted = (await newer.innerText()).match(/\d[\w.]*/)[0];
  check("which opens its newest version", (await field.inputValue()) === "lodash" && wanted !== "4.17.20" && (await list.getByRole("button", { name: /for development/ }).count()) === 0, wanted);
  await page.screenshot({ path: join(tmpdir(), "packages-update.png") });
  await newer.click();
  const updated = async () => (await text("package.json")).replace(/\s/g, "");
  let json = "";
  for (let i = 0; i < 40 && !json.includes(`"lodash":"^${wanted}"`); i++) { await sleep(1000); json = await updated(); }
  check("and one click takes it there, still for development", json.includes(`"lodash":"^${wanted}"`) && !json.includes('"dependencies"'), json.slice(0, 200));
  check("the warning is gone by itself", await update.waitFor({ state: "detached", timeout: 60_000 }).then(() => true, () => false));

  // Someone who may only look.
  const other = await browser.signIn("test2@codechatter.local");
  await other.page.goto(`${BASE}/rooms/${room}`);
  await other.page.getByRole("tree", { name: "Files" }).waitFor({ timeout: 90_000 }).catch(() => {});
  const link = await (await call("GET", `/api/rooms/${room}/invite-link`)).json();
  await other.page.context().request.post(`${BASE}/api/rooms/join`, { headers: { origin: BASE }, data: { code: room, inviteToken: link.token ?? link.inviteToken } });
  const { user: second } = await (await other.page.context().request.get(`${BASE}/api/me`)).json();
  const changed = await call("PATCH", `/api/rooms/${room}/people/${second.id}`, { role: "viewer" });
  await other.page.reload();
  await openApp(other.page, "Dependencies");
  await other.page.getByRole("region", { name: "Dependencies", exact: true }).waitFor();
  await sleep(1500);
  check("a viewer isn't offered to add one", changed.ok() && (await other.page.getByRole("region", { name: "Add a package" }).count()) === 0, `HTTP ${changed.status()}`);
  const refused = await other.page.context().request.get(`${BASE}/api/rooms/${room}/dependencies/search?source=npm&q=x1`);
  check("and the API refuses them", refused.status() === 403, `HTTP ${refused.status()}`);
  for (const bad of ["source=npm&name=..%2F..%2Fadmin", "source=npm&name=x%27%3B%20id", "source=nowhere&name=x"]) {
    const answer = await call("GET", `/api/rooms/${room}/dependencies/package?${bad}`);
    check(`a name that can't be one is refused (${decodeURIComponent(bad)})`, answer.status() === 400, `HTTP ${answer.status()}`);
  }
} catch (error) {
  const shot = join(tmpdir(), "packages-failed.png");
  await page?.screenshot({ path: shot }).catch(() => {});
  check("flow completes", false, `${error.message.split("\n")[0]} (screenshot: ${shot})`);
} finally {
  if (room) check("the room is deleted", (await call("DELETE", `/api/rooms/${room}`)).ok());
  await browser.browser.close();
  finish();
}
