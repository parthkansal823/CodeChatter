// Import from n8n in the Automations tool, in a browser in E2ETST: what isn't JSON said, a workflow pasted (a webhook, Edit Fields and a Slack node
// we have no step for), what it becomes said before anything's made, then the flow added with its steps on the chart and the Slack node's note on
// its turned-off step; axe on the dialog, light and dark. It removes the flow. (Imported flows running on the engine: apps/runner's
// automation-n8n-import.e2e.ts.)
//   node test/automation-n8n-import.e2e.mjs        (from apps/web, with the dev stack running)
import { readdirSync, readFileSync } from "node:fs";

import { check, finish, fromMore, launch, openApp, sleep } from "./browser.mjs";

const STORE = new URL("../../../node_modules/.pnpm/", import.meta.url);
const AXE = readFileSync(new URL(`${readdirSync(STORE).find((each) => each.startsWith("axe-core@"))}/node_modules/axe-core/axe.min.js`, STORE), "utf8");
const A11Y_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

const { browser, signIn, errors } = await launch();
const { page } = await signIn("test1@codechatter.local", { width: 1440, height: 900 });
const tool = page.getByRole("region", { name: "Automations", exact: true });
const chart = tool.getByRole("group", { name: "The steps of this automation" });
const dialog = page.getByRole("dialog", { name: "Import from n8n" });
const files = page.getByRole("tree", { name: "Files", exact: true });
const ok = (promise) => promise.then(() => true, () => false);
const name = `UI import ${Date.now().toString(36)}`;
const WORKFLOW = {
  name,
  nodes: [
    { id: "1", name: "Webhook", type: "n8n-nodes-base.webhook", typeVersion: 2, position: [0, 0], parameters: { httpMethod: "POST", path: "orders" } },
    { id: "2", name: "Tidy", type: "n8n-nodes-base.set", typeVersion: 3.4, position: [220, 0], parameters: { mode: "manual", includeOtherFields: true, assignments: { assignments: [{ id: "a", name: "who", value: "={{ $json.body.name }}", type: "string" }] } } },
    { id: "3", name: "Post", type: "n8n-nodes-base.slack", typeVersion: 2.2, position: [440, 0], parameters: { select: "channel", text: "hi" } },
  ],
  connections: { Webhook: { main: [[{ node: "Tidy", type: "main", index: 0 }]] }, Tidy: { main: [[{ node: "Post", type: "main", index: 0 }]] } },
};

async function audit(label) {
  await sleep(500); // the dialog fading in would read as faint text
  if (!(await page.evaluate(() => Boolean(window.axe)))) await page.evaluate(AXE);
  const found = await page.evaluate(async (tags) => {
    const result = await window.axe.run({ include: [['[role="dialog"]']] }, { runOnly: { type: "tag", values: tags }, resultTypes: ["violations"] });
    return result.violations.map((rule) => `${rule.id}×${rule.nodes.length}`);
  }, A11Y_TAGS);
  check(label, found.length === 0, found.join(", "));
}
let made = null;

try {
  await openApp(page, "Automations");
  const open = tool.getByRole("button", { name: "Import from n8n" });
  await open.waitFor({ timeout: 60_000 });
  await open.click();
  check("theDialogOpens", await ok(dialog.waitFor({ timeout: 10_000 })));
  const json = dialog.getByLabel("The n8n workflow's JSON");
  const add = dialog.getByRole("button", { name: "Add the automation" });
  check("nothingToAddYet", await add.isDisabled());

  // ---- What isn't a workflow ----
  await json.fill("{ nope");
  check("whatIsntJsonIsSaid", await ok(dialog.getByRole("alert").filter({ hasText: "That isn't JSON" }).waitFor({ timeout: 5_000 })));
  check("andCantBeAdded", await add.isDisabled());

  // ---- A workflow, and what it becomes ----
  await json.fill(JSON.stringify(WORKFLOW, null, 2));
  const report = dialog.getByRole("region", { name: "What it becomes" });
  check("whatItBecomesIsSaid", await ok(report.getByText(`${name}: 2 of 3 nodes made into steps.`).waitFor({ timeout: 5_000 })), await report.textContent().catch(() => ""));
  check("whatsLeftToDo", await ok(report.getByRole("heading", { name: "To do by hand (1)" }).waitFor({ timeout: 2_000 })) && (await report.getByText(/Post: There's a Slack piece here: put its step in instead/).count()) === 1, await report.textContent().catch(() => ""));
  check("andWhatChanged", (await report.getByText(/Webhook: Its address is new: n8n's was \/orders \(POST\)/).count()) === 1);
  await audit("axeOnTheDialogLight");
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached", timeout: 5_000 });
  await fromMore(page, "Dark theme");
  await open.click();
  await json.fill(JSON.stringify(WORKFLOW));
  await report.waitFor({ timeout: 5_000 });
  await audit("axeOnTheDialogDark");
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached", timeout: 5_000 });
  await fromMore(page, "Light theme");
  await open.click();
  await json.fill(JSON.stringify(WORKFLOW));
  await report.waitFor({ timeout: 5_000 });

  // ---- Added: a flow with its steps ----
  await add.click();
  check("theDialogCloses", await ok(dialog.waitFor({ state: "detached", timeout: 5_000 })));
  check("itsStepsAreOnTheChart", await ok(chart.getByRole("button", { name: /^Step Tidy,/ }).waitFor({ timeout: 15_000 })) && (await chart.getByRole("button", { name: /^Step Post,/ }).count()) === 1);
  made = (await tool.getByLabel("Automation to show").inputValue()).split("/").at(-1);
  check("itsFileIsNamedForIt", made === `${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.flow.json`, made);
  check("theLeftOutNodesNoteIsOnItsStep", (await chart.getByText(/It's a turned-off step for now/).count()) >= 1);
} catch (error) {
  check("noCrash", false, error.stack ?? String(error));
} finally {
  if (await page.evaluate(() => document.documentElement.classList.contains("dark")).catch(() => false)) await fromMore(page, "Light theme").catch(() => {});
  if (made) {
    await tool.getByRole("button", { name: "Insights" }).click().catch(() => {});
    const item = files.getByRole("treeitem", { name: made, exact: true });
    if (!(await item.isVisible().catch(() => false))) await files.getByRole("treeitem", { name: "automations", exact: true }).click().catch(() => {});
    await item.click().catch(() => {});
    await item.press("Delete").catch(() => {});
    await sleep(800);
    check("itsFlowIsRemoved", (await item.count()) === 0);
  }
  check("noPageErrors", errors.length === 0, errors.join(" | "));
  await browser.close();
  finish();
}
