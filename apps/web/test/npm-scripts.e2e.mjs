// The room's npm scripts in Run and debug, two people in a disposable room: a script is picked without any
// launch.json and debugged, stopping in the process it starts; every process is listed, and each person can look at
// another without moving the room; pausing one that's running; a script put in launch.json, to give it settings.
//   node test/npm-scripts.e2e.mjs        (from apps/web, with the dev stack running; SHOTS=<folder> keeps pictures)
import { tmpdir } from "node:os";
import { join } from "node:path";

import { BASE, check, finish, launch } from "./browser.mjs";

const ok = (promise) =>
  promise.then(
    () => true,
    () => false,
  );
const { browser, errors, signIn } = await launch();
const shot = (page, name) => process.env.SHOTS && page.screenshot({ path: join(process.env.SHOTS, `${name}.png`) });
let room = null;
let call;
let a;

try {
  ({ page: a } = await signIn("test1@codechatter.local"));
  const { page: b } = await signIn("test2@codechatter.local");
  call = (method, path, data) => a.context().request.fetch(`${BASE}${path}`, { method, headers: { origin: BASE }, ...(data && { data }) });
  room = (await (await call("POST", "/api/rooms", { name: "Scripts room", description: "", templateId: "blank", visibility: "public", joinPolicy: "open" })).json()).id;
  await a.goto(`${BASE}/rooms/${room}`);
  await a.getByRole("tree", { name: "Files" }).waitFor({ timeout: 60_000 });

  /** A new file with this text, and a breakpoint on a line of it. */
  const write = async (name, text, line) => {
    await a.getByRole("button", { name: "New file" }).click();
    await a.getByPlaceholder("name.ext").fill(name);
    await a.getByPlaceholder("name.ext").press("Enter");
    await a.getByRole("tab", { name: new RegExp(`^${name.replace(".", "\\.")}`) }).waitFor({ timeout: 15_000 });
    await a.locator(".monaco-editor .view-lines").first().click();
    await a.keyboard.insertText(text);
    if (!line) return;
    await a.keyboard.press("Control+Home");
    for (let i = 1; i < line; i++) await a.keyboard.press("ArrowDown");
    await a.keyboard.press("F9");
  };
  await write("child.js", ["const n = 21;", "const answer = n * 2;", "process.send(answer);", "setInterval(() => (globalThis.ticks = Date.now()), 50);"].join("\n"), 3);
  await write("app.js", ['const child = require("node:child_process").fork("child.js");', 'const label = "from the server";', 'child.on("message", (got) => console.log(label, got));', 'console.log("server is up");'].join("\n"), 4);
  await write("package.json", JSON.stringify({ name: "scripts", private: true, scripts: { predev: "echo getting ready", dev: "node app.js", other: "echo other" } }));

  await a.getByRole("navigation", { name: "Panels" }).getByRole("button", { name: "Run and debug" }).click();
  const view = a.getByRole("region", { name: "Run and debug" });
  await view.getByRole("combobox", { name: "Configuration" }).click();
  await a.getByRole("option", { name: "npm run dev" }).waitFor({ timeout: 15_000 });
  const options = await a.getByRole("option").allInnerTexts();
  check("the room's scripts are offered without a launch.json", options.includes("npm run other") && !options.some((name) => /predev/.test(name)) && (await a.getByText("Scripts in package.json").isVisible()), options.join(", "));
  await shot(a, "scripts-picker");
  await a.getByRole("option", { name: "npm run dev" }).click();

  // Both processes stop: the room is at whichever stopped first, and the other is in the list.
  await b.goto(`${BASE}/rooms/${room}`);
  await b.getByRole("navigation", { name: "Panels" }).getByRole("button", { name: "Run and debug" }).click({ timeout: 60_000 });
  const theirs = b.getByRole("region", { name: "Run and debug" });
  await view.getByRole("button", { name: "Debug: npm run dev" }).click();
  await view.getByRole("status").filter({ hasText: "paused" }).waitFor({ timeout: 120_000 });
  const list = view.getByRole("list", { name: "Threads and processes" });
  const row = (name, scope = list) => scope.getByRole("listitem").filter({ hasText: name });
  check("a script stops in the processes it starts", (await ok(row("app.js").getByText("paused").waitFor({ timeout: 30_000 }))) && (await ok(row("child.js").getByText("paused").waitFor({ timeout: 30_000 }))));
  check("npm itself is listed, running", await row("npm [").getByText("running").isVisible());
  check("what's being debugged is said", (await view.getByRole("status").innerText()).includes("npm run-script dev"));
  const variable = (scope, name) => scope.getByRole("tree", { name: "Variables" }).getByRole("treeitem", { name }).first();
  await row("child.js").getByRole("button").first().click();
  check("the child's variables", await ok(variable(view, "answer = 42").waitFor({ timeout: 15_000 })));
  await shot(a, "scripts-threads");
  await row("app.js").getByRole("button").first().click();
  check("the server's variables, picked from the list", await ok(variable(view, /^label = /).waitFor({ timeout: 15_000 })));
  await row("child.js").getByRole("button").first().click();
  await variable(view, "answer = 42").waitFor({ timeout: 15_000 });

  // The other person looks at the server while the first is at the child.
  const theirList = theirs.getByRole("list", { name: "Threads and processes" });
  await row("app.js", theirList).getByRole("button").first().click({ timeout: 30_000 });
  check("each person looks at the process they pick", (await ok(variable(theirs, /^label = /).waitFor({ timeout: 15_000 }))) && (await variable(view, "answer = 42").isVisible()));

  // The child, which this person is at, carries on alone; then it's paused from the list.
  await view.getByRole("toolbar", { name: "Debug controls" }).getByRole("button", { name: "Continue" }).click();
  const pause = list.getByRole("button", { name: /^Pause child\.js/ });
  check("one process carries on by itself", (await ok(pause.waitFor({ timeout: 15_000 }))) && (await row("app.js").getByText("paused").isVisible()));
  await pause.click();
  check("a running process is paused from the list", await ok(row("child.js").getByText("paused").waitFor({ timeout: 15_000 })));
  await a.emulateMedia({ colorScheme: "dark" });
  await shot(a, "scripts-threads-dark");
  await a.emulateMedia({ colorScheme: "light" });
  await view.getByRole("button", { name: "Stop" }).click();
  const again = view.getByRole("button", { name: "Debug: npm run dev" });
  check("Stop ends them all", (await ok(again.waitFor({ timeout: 30_000 }))) && (await list.count()) === 0);

  // Into launch.json, where it can be given settings: it's the same choice, from there now.
  await view.getByRole("button", { name: /^Add npm run dev to launch\.json/ }).click();
  check("a script goes into launch.json", (await ok(a.getByRole("tab", { name: /launch\.json/ }).waitFor({ timeout: 15_000 }))) && (await ok(a.locator(".monaco-editor .view-lines", { hasText: '"run-script"' }).first().waitFor({ timeout: 15_000 }))));
  check("and it's still picked", (await ok(view.getByRole("button", { name: "Edit launch.json" }).waitFor({ timeout: 10_000 }))) && (await again.isVisible()));
  await view.getByRole("combobox", { name: "Configuration" }).click();
  check("once, not twice", (await a.getByRole("option", { name: "npm run dev" }).count()) === 1);
  await a.keyboard.press("Escape");
  await a.setViewportSize({ width: 390, height: 844 });
  check("nothing goes off a phone's screen", await a.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
} catch (error) {
  const failed = join(tmpdir(), "npm-scripts-failed.png");
  await a?.screenshot({ path: failed }).catch(() => {});
  check("flowCompletes", false, `${error instanceof Error ? error.message.split("\n").slice(0, 3).join(" ") : String(error)} (screenshot: ${failed})`);
} finally {
  if (room) await call("DELETE", `/api/rooms/${room}`).catch(() => {});
  await browser.close();
}
check("noPageErrors", errors.length === 0, errors.join(" | "));
finish();
