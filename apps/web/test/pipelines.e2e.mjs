// The Pipelines tool in a browser, with real runs in the room's sandbox: the first pipeline made from the room's files, a run two people watch, its output as it
// comes, a step that fails and the AI asked why, a question the other person answers, stopping, a file with a mistake, the editor's help in a pipeline's file,
// starting by itself, a link that opens the tool, and a phone. Only the AI's answer is stood in for. Its files are removed.
//   node test/pipelines.e2e.mjs        (from apps/web, with the dev stack running; the room's sandbox must have pipeline.py)
import { readFile } from "node:fs/promises";

import { BASE, ROOM, check, finish, launch, sleep, openApp } from "./browser.mjs";

const ok = (promise) =>
  promise.then(
    () => true,
    () => false,
  );
const { browser, errors, signIn } = await launch();
const { page: a, context } = await signIn("test1@codechatter.local");
await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: BASE });
/** For looking at: SHOTS=<folder>. */
const shot = async (page, name) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/pipelines-${name}.png` });
};
const tool = a.getByRole("region", { name: "Pipelines", exact: true });
const files = (page) => page.getByRole("tree", { name: "Files" });

const api = (page, path, data) => page.evaluate(async ([url, body]) => {
  const answer = await fetch(url, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {});
  return { status: answer.status, body: await answer.json().catch(() => null) };
}, [`/api/rooms/${ROOM}/pipelines${path}`, data]);

async function removeFolder(page = a) {
  const folder = files(page).getByRole("treeitem", { name: /^pipelines\b/ });
  if (!(await folder.count())) return;
  await folder.first().focus();
  await page.keyboard.press("Delete");
  await sleep(600);
  const confirm = page.getByRole("alertdialog").getByRole("button", { name: /Delete/ });
  if (await confirm.count()) await confirm.click();
  await sleep(800);
}
/** Replaces what the open editor has. */
async function writeInEditor(text) {
  await a.locator(".monaco-editor .view-lines").first().click();
  await a.keyboard.press("Control+a");
  // Pasted, so the editor doesn't indent it as it would what's typed.
  await a.evaluate((value) => navigator.clipboard.writeText(value), text);
  await a.keyboard.press("Control+v");
  await sleep(400);
}
/** Opens the chosen pipeline's file from the tool, changes it, and comes back once the tool has read it. */
async function change(text, seen) {
  await tool.getByRole("button", { name: /^pipelines\/check\.yaml$/ }).click();
  await a.getByRole("tab", { name: /check\.yaml/ }).waitFor({ timeout: 15_000 });
  await sleep(600);
  await writeInEditor(text);
  await openApp(a, "Pipelines");
  return ok(seen().waitFor({ timeout: 30_000 }));
}
const stages = tool.getByRole("list", { name: "Stages" });
const output = (name) => tool.getByRole("region", { name: `Output of ${name}` });
const run = () => tool.getByRole("button", { name: "Run", exact: true }).click();
const says = (text, ms = 40_000) => ok(tool.getByRole("status").filter({ hasText: text }).waitFor({ timeout: ms }));

/** Runs a shell line in the room, through its own Run button. */
async function runInRoom(line) {
  const name = `pipelines_shell_${Date.now().toString(36)}.sh`;
  await a.getByRole("button", { name: "New file" }).click();
  await a.getByPlaceholder("name.ext").fill(name);
  await a.getByPlaceholder("name.ext").press("Enter");
  await a.getByRole("tab", { name: new RegExp(name) }).waitFor({ timeout: 15_000 });
  await sleep(500);
  await a.locator(".monaco-editor .view-lines").first().click();
  await a.keyboard.insertText(`${line}\n`);
  await sleep(1500);
  await a.getByRole("button", { name: "Run", exact: true }).first().click();
  await sleep(4000);
  await files(a).getByRole("treeitem", { name: new RegExp(`^${name}`) }).focus();
  await a.keyboard.press("Delete");
  await sleep(800);
}

try {
  await removeFolder();
  // The runs an earlier time left are in the sandbox's home, not the room's files.
  await runInRoom('rm -rf "$HOME/pipelines"');
  await openApp(a, "Pipelines");

  // --- The first one ---
  check("itExplainsItselfWhenEmpty", await ok(tool.getByRole("heading", { name: "Check, test and build in one go" }).waitFor({ timeout: 40_000 })), await tool.innerText());
  await shot(a, "empty");
  await tool.getByRole("button", { name: "Make a pipeline" }).click();
  check("theFirstIsMadeAndShown", await ok(stages.waitFor({ timeout: 40_000 })), await tool.innerText());
  check("itsFileIsInTheRoom", (await files(a).getByRole("treeitem", { name: /^pipelines\b/ }).count()) === 1);
  await shot(a, "made");
  check("itSaysItHasntRun", (await tool.getByRole("navigation", { name: "Pipelines in this room" }).innerText()).includes("Not run yet"));

  // --- A run, watched by two ---
  check("aChangedFileIsReadAgain", await change('name: Everything\nstages:\n  - name: Look\n    steps:\n      - { name: One, run: "for i in 1 2 3 4 5 6; do echo line $i; sleep 1; done" }\n      - { name: Two, run: "echo two" }\n  - { name: Test, run: "echo 3 passed" }\n', () => tool.getByRole("heading", { name: "Everything" })), await tool.innerText());
  const { page: b } = await signIn("test2@codechatter.local");
  await openApp(b, "Pipelines");
  const theirs = b.getByRole("region", { name: "Pipelines", exact: true });
  await theirs.getByRole("list", { name: "Stages" }).waitFor({ timeout: 30_000 });
  await run();
  check("itsOutputShowsAsItComes", await ok(output("One").getByText(/line 2/).waitFor({ timeout: 15_000 })) && !(await output("One").innerText()).includes("line 6"), await tool.innerText());
  await shot(a, "running");
  check("theOtherPersonSeesItRunning", await ok(theirs.getByRole("status").filter({ hasText: "Running" }).waitFor({ timeout: 12_000 })));
  check("itPasses", await says("Passed"));
  check("theOtherPersonSeesHowItWent", await ok(theirs.getByRole("status").filter({ hasText: "Passed" }).waitFor({ timeout: 12_000 })));
  await stages.getByRole("button", { name: /One/ }).click();
  check("aStepsOutputIsThereAfterwards", await ok(output("One").getByText(/line 1[\s\S]*line 6/).waitFor({ timeout: 10_000 })), await output("One").innerText().catch(() => ""));
  check("eachLineIsThereOnce", ((await output("One").innerText()).match(/line 3/g) ?? []).length === 1);
  check("theRunIsListed", (await tool.getByRole("region", { name: "Runs" }).getByRole("button").count()) >= 1);

  // --- One that fails ---
  await change('name: Broken\nstages:\n  - { name: Test, run: "echo the total is wrong; exit 3" }\n  - { name: Ship, run: echo shipped }\nfinally:\n  - { name: Tidy, run: echo tidied }\n', () => tool.getByRole("heading", { name: "Broken" }));
  await run();
  check("itFails", await says("Failed"));
  check("theFailedStepIsShown", await ok(output("Test").getByText("the total is wrong", { exact: false }).last().waitFor({ timeout: 10_000 })) && /exit code 3/.test(await output("Test").innerText()), await tool.innerText());
  check("whatFollowsIsSkippedAndTidyingRuns", /Ship\s*Skipped/.test(await stages.innerText()) && /Tidy\s*Passed/.test(await stages.innerText()), await stages.innerText());
  await shot(a, "failed");
  let asked = null;
  await a.route("**/api/rooms/*/ai/chat", async (route) => {
    asked = route.request().postDataJSON();
    await route.fulfill({ status: 503, contentType: "application/problem+json", body: JSON.stringify({ detail: "Stood in for." }) });
  });
  const why = output("Test").getByRole("button", { name: "Ask the AI why" });
  if (await why.count()) {
    await why.click();
    for (let i = 0; i < 40 && !asked; i += 1) await sleep(250);
    check("theAiIsGivenTheCommandAndItsOutput", /exit code 3/.test(JSON.stringify(asked)) && /the total is wrong/.test(JSON.stringify(asked)), JSON.stringify(asked)?.slice(0, 300));
  } else console.log("      (no AI set up here: its button isn't shown)");
  await a.unroute("**/api/rooms/*/ai/chat");

  // --- One that asks ---
  await change('name: Deploy\nstages:\n  - { name: Go live, ask: "Put it live?", run: echo it is live }\n', () => tool.getByRole("heading", { name: "Deploy" }));
  await run();
  const question = theirs.getByRole("alert").filter({ hasText: "Put it live?" });
  check("everyoneIsAsked", (await ok(tool.getByRole("alert").filter({ hasText: "Put it live?" }).waitFor({ timeout: 15_000 }))) && (await ok(question.waitFor({ timeout: 15_000 }))));
  await shot(b, "asks");
  await question.getByRole("button", { name: "Yes, go on" }).click();
  check("theOthersYesLetsItGoOn", (await says("Passed")) && /test2|Second|said yes/i.test(await stages.innerText()), await stages.innerText());
  await b.context().close();

  // --- What a run kept, and stages that run only when ---
  await change(
    'name: Report\nstages:\n  - { name: Release, when: [schedule, commit], run: echo released }\n  - { name: Coverage, run: "mkdir -p /workspace/pipelines-e2e-out && echo 91% > pipelines-e2e-out/total.txt && echo 9 > pipelines-e2e-out/missing.txt", keep: pipelines-e2e-out }\n  - { name: Lost, run: "true", keep: no-such-folder }\nfinally:\n  - { name: Tidy, run: rm -rf pipelines-e2e-out }\n  - { name: Tell, when: failed, run: echo failed }\n',
    () => tool.getByRole("heading", { name: "Report" }),
  );
  await run();
  await stages.getByText(/^Tell$/).waitFor({ timeout: 20_000 });
  const ended = await says("Passed");
  check("whenAStageRunsIsInWords", /Release[\s\S]*Only when started on its schedule or by a commit/.test(await stages.innerText()) && /Tidy[\s\S]*Always runs[\s\S]*Tell[\s\S]*Only if it failed/.test(await stages.innerText()), await stages.innerText());
  const keptFiles = tool.getByRole("region", { name: "Files this run kept" });
  check("whatItKeptIsThereToDownload", ended && (await ok(keptFiles.getByRole("link", { name: "Download what Coverage kept" }).waitFor({ timeout: 10_000 }))) && /2 files/.test(await keptFiles.innerText()), await tool.innerText());
  check("whatMadeNothingSaysSo", /Lost: There was nothing to keep at no-such-folder/.test(await keptFiles.innerText()), await keptFiles.innerText());
  check("stagesForAnotherTimeAreSkipped", /Release\s*Skipped/.test(await stages.innerText()) && /Tell\s*Skipped/.test(await stages.innerText()), await stages.innerText());
  check("aLongCommandStaysInItsCard", await stages.evaluate((list) => [...list.querySelectorAll(":scope > li")].every((card) => [...card.querySelectorAll("*")].every((each) => each.getBoundingClientRect().right <= card.getBoundingClientRect().right))));
  await shot(a, "kept");
  await a.emulateMedia({ colorScheme: "dark" });
  await sleep(500);
  await shot(a, "kept-dark");
  await a.emulateMedia({ colorScheme: "light" });
  await a.setViewportSize({ width: 390, height: 800 });
  await sleep(800);
  await shot(a, "kept-phone");
  check("itFitsAPhone", await a.evaluate(() => document.documentElement.scrollWidth <= innerWidth) && (await keptFiles.evaluate((section) => section.scrollWidth <= section.clientWidth + 1)));
  await a.setViewportSize({ width: 1440, height: 900 });
  await sleep(500);
  const [download] = await Promise.all([a.waitForEvent("download", { timeout: 20_000 }), keptFiles.getByRole("link", { name: "Download what Coverage kept" }).click()]);
  const zip = await readFile(await download.path());
  check("itComesAsAZip", /^check-Coverage-.*\.zip$/.test(download.suggestedFilename()) && zip.subarray(0, 2).toString() === "PK" && zip.includes("pipelines-e2e-out/total.txt"), download.suggestedFilename());

  // --- Stopping ---
  await change('name: Slow\nstages:\n  - { name: Wait, run: sleep 60 }\n', () => tool.getByRole("heading", { name: "Slow" }));
  await run();
  await tool.getByRole("button", { name: "Stop", exact: true }).click();
  check("itStops", await says("Stopped"), await tool.innerText());

  // --- The editor's help, and a mistake ---
  await change('name: Slow\nstages:\n  - { name: Wait, rnu: sleep 1 }\n', () => tool.getByText(/can.t have “rnu”/));
  check("aMistakeIsExplained", (await tool.getByText(/Stage 1/).innerText()).includes("rnu") && (await tool.getByRole("button", { name: "Run", exact: true }).isDisabled()), await tool.innerText());
  await shot(a, "mistake");
  await tool.getByRole("button", { name: "Open it" }).click();
  check("theEditorMarksItToo", await ok(a.locator(".squiggly-error, .squiggly-warning").first().waitFor({ timeout: 25_000 })));
  await writeInEditor("name: Nightly\n");
  await a.keyboard.press("Control+End");
  await a.keyboard.press("Control+Space");
  const suggestions = a.locator(".suggest-widget.visible");
  check("theEditorKnowsWhatAPipelineCanHave", await ok(suggestions.getByText("stages").first().waitFor({ timeout: 15_000 })) && !/apiVersion/.test(await suggestions.innerText()), await suggestions.innerText().catch(() => ""));
  await shot(a, "editor");
  await a.keyboard.press("Escape");

  // --- By itself ---
  await writeInEditor('name: Nightly\non: { schedule: "0 2 * * *", chat: /nightly }\nstages:\n  - { name: Say, run: echo night }\n');
  await openApp(a, "Pipelines");
  const byItself = tool.getByRole("switch", { name: "Start by itself" });
  check("whatStartsItIsInWords", await ok(tool.getByText("Every day at 02:00 (UTC), or when a chat message starts with /nightly.", { exact: false }).waitFor({ timeout: 30_000 })), await tool.innerText());
  check("itIsOffUntilTurnedOn", (await byItself.getAttribute("aria-checked")) === "false");
  await byItself.click();
  check("onItSaysWhenItRunsNext", await ok(tool.getByText(/Next: /).waitFor({ timeout: 10_000 })) && (await byItself.getAttribute("aria-checked")) === "true");
  check("theListMarksIt", (await tool.getByRole("img", { name: "Starts by itself" }).count()) === 1);
  await change('name: Nightly\non: { schedule: "30 3 * * *" }\nstages:\n  - { name: Say, run: echo night }\n', () => tool.getByText(/The file says something else now: every day at 03:30/));
  await shot(a, "starts");
  await tool.getByRole("button", { name: "Update" }).click();
  check("theFilesNewTimeIsTaken", await ok(tool.getByText(/Every day at 03:30 \(UTC\)\. Next: /).waitFor({ timeout: 10_000 })), await tool.innerText());
  await byItself.click();
  await a.waitForFunction(() => document.querySelector('[role="switch"][id="pipeline-starts"]')?.getAttribute("aria-checked") === "false", undefined, { timeout: 10_000 }).catch(() => {});
  // The switch shows it at once, before the server has answered.
  let left;
  for (let i = 0; i < 20 && left !== 0; i += 1) {
    left = (await api(a, "/starts")).body.length;
    if (left) await sleep(250);
  }
  check("itTurnsOff", left === 0, left);

  // --- A link from a notification ---
  await a.goto(`${BASE}/rooms/${ROOM}?tool=pipelines`);
  check("aLinkOpensTheTool", await ok(tool.getByRole("heading", { name: "Nightly" }).waitFor({ timeout: 60_000 })) && !a.url().includes("tool="), a.url());

  // --- A phone ---
  await a.setViewportSize({ width: 390, height: 800 });
  await sleep(800);
  await shot(a, "phone");
  const wide = await tool.evaluate((section) => [...section.querySelectorAll("*")].filter((each) => each.scrollWidth > each.clientWidth + 1 && getComputedStyle(each).overflowX === "auto").length + (document.documentElement.scrollWidth > innerWidth ? 1 : 0));
  check("nothingGoesOffThePhonesScreen", wide === 0 && (await tool.getByRole("button", { name: "Run", exact: true }).isVisible()), wide);
  await a.setViewportSize({ width: 1440, height: 900 });
  check("noPageErrors", errors.length === 0, errors.join(" | "));
} catch (error) {
  check("nothingThrew", false, String(error.stack));
  if (process.env.SHOTS) await a.screenshot({ path: `${process.env.SHOTS}/pipelines-threw.png` });
} finally {
  for (const one of (await api(a, "/starts").catch(() => null))?.body ?? []) await api(a, "/starts", { enabled: false, path: one.path });
  const status = (await api(a, "", { op: "status" }).catch(() => null))?.body;
  for (const one of [status?.running, ...(status?.waiting ?? [])].filter(Boolean)) await api(a, "", { op: "stop", id: one.id });
  await removeFolder().catch(() => {});
  await sleep(1000);
  await browser.close();
}
finish();
