// Any language and any framework, as people meet them: Run on a file nothing knows asks how, once, and remembers for everyone; a script runs by its
// first line; and the Dev server tab works out how a project starts from its files, starts it, and finds its port. No downloads.
//   node test/any-language.e2e.mjs        (from apps/web, with the dev stack running)
import { ROOM, check, finish, launch } from "./browser.mjs";

const ok = (promise) =>
  promise.then(
    () => true,
    () => false,
  );
const stamp = Date.now().toString(36);
const { browser, errors, signIn } = await launch();
const [{ page: a, context }, { page: b }] = await Promise.all([signIn("test1@codechatter.local"), signIn("test2@codechatter.local")]);
await context.grantPermissions(["clipboard-read", "clipboard-write"]);

const files = (page) => page.getByRole("tree", { name: "Files" });
const row = (page, name) => files(page).getByRole("treeitem", { name: new RegExp(`^${name.replaceAll(".", "\\.")}`) });
const runButton = (page) => page.locator("header").getByRole("button", { name: /^Run/ });
const output = (page) => page.locator(".xterm-rows:visible").first();
const mine = [];
async function make(name, text) {
  await a.getByRole("button", { name: "New file", exact: true }).click();
  await a.getByPlaceholder("name.ext").fill(name);
  await a.getByPlaceholder("name.ext").press("Enter");
  mine.push(name);
  await a.getByRole("tab", { name: new RegExp(name.replaceAll(".", "\\.")) }).waitFor({ timeout: 15_000 });
  await a.locator(".monaco-editor .view-lines:visible").first().click();
  await a.evaluate((value) => navigator.clipboard.writeText(value), text);
  await a.keyboard.press("Control+a");
  await a.keyboard.press("Control+v");
  await a.getByText(text.trim().split("\n")[0].slice(0, 20)).first().waitFor();
}

try {
  if (await row(a, ".codechatter").count()) throw new Error("The test room already has a .codechatter folder. Remove it first.");
  mine.push(".codechatter");

  // A language nobody knows: Run asks how.
  await make(`poem_${stamp}.shout`, `quiet words ${stamp}\n`);
  await runButton(a).click();
  const ask = a.getByRole("dialog", { name: `How should poem_${stamp}.shout run?` });
  check("runAsksHow", await ok(ask.waitFor()));
  check("aCommandIsNeeded", await ask.getByRole("button", { name: "Save and run" }).isDisabled());
  await ask.getByLabel("Command").fill("tr a-z A-Z < {file}");
  await ask.getByLabel("Tools it needs (optional)").fill("--bad");
  await ask.getByRole("button", { name: "Save and run" }).click();
  check("aBadToolIsExplained", await ok(ask.getByRole("alert").filter({ hasText: "package name" }).waitFor()));
  await ask.getByLabel("Tools it needs (optional)").fill("");
  await a.screenshot({ path: ".next/how-to-run.png" });
  await ask.getByRole("button", { name: "Save and run" }).click();
  check("thenItRuns", await ok(output(a).getByText(`QUIET WORDS ${stamp.toUpperCase()}`).waitFor({ timeout: 60_000 })));

  // Remembered, for the other person too.
  await row(b, `poem_${stamp}.shout`).dblclick();
  await runButton(b).click();
  check("theOtherPersonJustRunsIt", await ok(output(b).getByText(`QUIET WORDS ${stamp.toUpperCase()}`).waitFor({ timeout: 30_000 })) && (await b.getByRole("dialog").count()) === 0);

  // A script with no extension, by its first line.
  await make(`tool_${stamp}`, `#!/usr/bin/env python3\nprint("first line", 6 * 7)\n`);
  await runButton(a).click();
  check("aScriptRunsByItsFirstLine", await ok(output(a).getByText("first line 42").waitFor({ timeout: 30_000 })));

  // A framework: worked out from its files. room.json only says how .shout files run so far.
  await make("Procfile", `web: python3 -c "import http.server as h; h.test(h.SimpleHTTPRequestHandler, port=int('$PORT'))"\n`);
  await a.getByRole("tab", { name: "Dev server", exact: true }).click();
  const setup = a.getByRole("form", { name: "How this room starts" });
  check("itWorksOutHowTheProjectStarts", await ok(setup.getByRole("button", { name: "Procfile" }).waitFor({ timeout: 15_000 })) && (await setup.getByLabel("Start command").inputValue()).startsWith("export PORT=8000; python3"));
  // The project's own devcontainer.json: its version, its port, and what a room does another way.
  await make(".devcontainer.json", `// How we work\n{ "image": "mcr.microsoft.com/devcontainers/python:1-3.12-bookworm", "forwardPorts": [8123], "features": { "ghcr.io/devcontainers/features/docker-in-docker:2": {} } }\n`);
  check("aDevcontainerSaysTheVersion", await ok(a.waitForFunction(() => [...document.querySelectorAll('form[aria-label="How this room starts"] input')].some((input) => input.value === "python=3.12"), null, { timeout: 15_000 })));
  check("andThePort", (await setup.getByLabel("Port (optional)").inputValue()) === "8123" && (await setup.getByLabel("Start command").inputValue()).startsWith("export PORT=8000; python3"));
  check("andWhatARoomDoesntDo", await setup.getByText("Rooms don't run Docker inside").isVisible());
  await a.screenshot({ path: ".next/dev-setup-container.png" });
  await setup.getByLabel("Tools from conda-forge (optional)").fill("");
  // Another port than the one it's told to use, with none said: the room finds it.
  await setup.getByLabel("Start command").fill("python3 -m http.server 4810");
  await setup.getByLabel("Port (optional)").fill("");
  await a.screenshot({ path: ".next/dev-setup.png" });
  await setup.getByRole("button", { name: "Save", exact: true }).click();
  check("savingShowsTheCommand", await ok(a.getByRole("button", { name: "Change how it starts" }).waitFor({ timeout: 15_000 })));
  await a.getByRole("button", { name: "Start", exact: true }).click();
  check("itStartsAndFindsThePort", await ok(a.getByText("Running on port 4810", { exact: true }).waitFor({ timeout: 40_000 })));
  await a.getByRole("button", { name: "Stop", exact: true }).last().click();
  check("itStops", await ok(a.getByText("Stopped", { exact: true }).first().waitFor({ timeout: 15_000 })));
} catch (error) {
  check("flowCompletes", false, error instanceof Error ? error.message.split("\n").slice(0, 5).join(" ") : String(error));
  await a.screenshot({ path: ".next/any-language-failed.png" }).catch(() => {});
} finally {
  await a.evaluate((room) => fetch(`/api/rooms/${room}/dev`, { method: "DELETE" }), ROOM).catch(() => {});
  await a.keyboard.press("Escape");
  for (const name of mine) {
    if (!(await row(a, name).count())) continue;
    await row(a, name).focus();
    await row(a, name).press("Delete");
    check(`${name.replace(stamp, "")}IsDeleted`, await ok(row(a, name).waitFor({ state: "detached", timeout: 10_000 })));
  }
  await browser.close();
}
check("noPageErrors", errors.length === 0, errors.join(" | "));
finish();
