// The room's data tables in the Automations tool, in a browser in E2ETST: a table made, typed columns added, a row added and its cells changed (a value
// that isn't its column's refused and put back), kept when the view is opened again, a column and a row removed, the table renamed and removed, and
// axe on the view, light and dark. It removes the table even when something fails. (The rows a flow's Data table step keeps: apps/runner's
// automation-tables.e2e.mjs.)
//   node test/automation-tables.e2e.mjs        (from apps/web, with the dev stack running)
import { readdirSync, readFileSync } from "node:fs";

import { check, finish, fromMore, launch, openApp, sleep } from "./browser.mjs";

const STORE = new URL("../../../node_modules/.pnpm/", import.meta.url);
const AXE = readFileSync(new URL(`${readdirSync(STORE).find((each) => each.startsWith("axe-core@"))}/node_modules/axe-core/axe.min.js`, STORE), "utf8");
const A11Y_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

const { browser, signIn, errors } = await launch();
const { page } = await signIn("test1@codechatter.local", { width: 1440, height: 900 });
const tool = page.getByRole("region", { name: "Automations", exact: true });
const view = tool.getByRole("region", { name: "Data tables", exact: true });
const ok = (promise) => promise.then(() => true, () => false);
const name = `UI table ${Date.now().toString(36)}`;
let made = false;

async function audit(label) {
  if (!(await page.evaluate(() => Boolean(window.axe)))) await page.evaluate(AXE);
  const found = await page.evaluate(async (tags) => {
    const result = await window.axe.run({ include: [['[aria-label="Data tables"]']] }, { runOnly: { type: "tag", values: tags }, resultTypes: ["violations"] });
    return result.violations.map((rule) => `${rule.id}×${rule.nodes.length}`);
  }, A11Y_TAGS);
  check(label, found.length === 0, found.join(", "));
}
const openTables = async () => {
  await tool.getByRole("button", { name: "Data tables", exact: true }).click();
  await view.waitFor({ timeout: 15_000 });
};

try {
  await openApp(page, "Automations");
  await tool.getByRole("button", { name: "Data tables", exact: true }).waitFor({ timeout: 60_000 });
  await openTables();

  // ---- A table, its columns, a row ----
  await view.getByLabel("A new table's name").fill(name);
  await view.getByRole("button", { name: "New", exact: true }).click();
  const table = view.getByRole("region", { name: `Table ${name}` });
  made = await ok(table.waitFor({ timeout: 15_000 }));
  check("aTableIsMade", made && (await view.getByRole("navigation", { name: "The room's data tables" }).getByRole("button", { name: new RegExp(`^${name}`) }).count()) === 1);
  for (const [column, kind] of [["title", "Text"], ["done", "True or false"], ["count", "Number"]]) {
    await table.getByLabel("A new column's name").fill(column);
    await table.getByLabel("Its kind").selectOption({ label: kind });
    await table.getByRole("button", { name: "Add a column" }).click();
    await table.getByRole("region", { name: "Its columns" }).getByText(column, { exact: true }).waitFor({ timeout: 10_000 });
  }
  check("withTypedColumns", (await table.getByRole("region", { name: "Its columns" }).getByRole("listitem").count()) === 3);
  await table.getByRole("button", { name: "Add a row" }).click();
  const title = table.getByLabel(/^title of row \d+$/);
  check("aRowIsAdded", await ok(title.waitFor({ timeout: 10_000 })));

  // ---- Cells changed, a wrong one refused ----
  await title.fill("Ship it");
  await title.press("Enter");
  await table.getByLabel(/^done of row \d+$/).selectOption("true");
  const count = table.getByLabel(/^count of row \d+$/);
  await count.fill("lots");
  await count.press("Enter");
  check("aValueThatIsntItsColumnsIsRefused", await ok(page.getByText(/count takes a number/).first().waitFor({ timeout: 10_000 })));
  await count.fill("3");
  await count.press("Enter");
  await sleep(1500);
  await audit("theViewHasNoAccessibilityProblemsInLight");
  await fromMore(page, "Dark theme");
  await page.waitForFunction(() => document.documentElement.classList.contains("dark"));
  await sleep(300);
  await audit("orInDark");
  await fromMore(page, "Light theme");
  await page.waitForFunction(() => !document.documentElement.classList.contains("dark"));

  // ---- Kept: the view opened again ----
  await tool.getByRole("button", { name: "Data tables", exact: true }).click();
  await openTables();
  await view.getByRole("navigation", { name: "The room's data tables" }).getByRole("button", { name: new RegExp(`^${name}`) }).click();
  await table.getByLabel(/^title of row \d+$/).waitFor({ timeout: 10_000 });
  check("theCellsAreKept", (await table.getByLabel(/^title of row \d+$/).inputValue()) === "Ship it" && (await table.getByLabel(/^done of row \d+$/).inputValue()) === "true" && (await table.getByLabel(/^count of row \d+$/).inputValue()) === "3");

  // ---- A column and a row removed, the table renamed ----
  await table.getByRole("button", { name: "Remove the column done" }).click();
  check("aColumnIsRemoved", await ok(table.getByLabel(/^done of row \d+$/).waitFor({ state: "detached", timeout: 10_000 })));
  await table.getByRole("button", { name: /^Remove row \d+$/ }).click();
  check("aRowIsRemoved", await ok(table.getByText("No rows yet", { exact: false }).waitFor({ timeout: 10_000 })));
  await table.getByRole("button", { name: "Rename", exact: true }).click();
  await table.getByLabel("The table's new name").fill(`${name} renamed`);
  await table.getByRole("button", { name: "Rename", exact: true }).click();
  const renamed = view.getByRole("region", { name: `Table ${name} renamed` });
  check("theTableIsRenamed", await ok(renamed.waitFor({ timeout: 10_000 })));

  // ---- Removed, after saying so ----
  await renamed.getByRole("button", { name: "Remove the table" }).click();
  await renamed.getByRole("group", { name: "Are you sure?" }).getByRole("button", { name: "Remove it" }).click();
  check("andRemoved", await ok(view.getByRole("navigation", { name: "The room's data tables" }).getByRole("button", { name: new RegExp(`^${name}`) }).waitFor({ state: "detached", timeout: 10_000 })));
  made = false;
} catch (error) {
  check("noUnexpectedError", false, error.stack ?? String(error));
} finally {
  if (await page.evaluate(() => document.documentElement.classList.contains("dark")).catch(() => false)) await fromMore(page, "Light theme").catch(() => {});
  if (made) {
    // Removed through the page's own API, as the test's table may be left half-renamed.
    const left = await page.evaluate(async (wanted) => {
      const ask = (body) => fetch("/api/rooms/E2ETST/automations", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then((response) => response.json());
      const { tables = [] } = await ask({ op: "tables", action: "list" });
      for (const table of tables.filter((each) => each.name.startsWith(wanted))) await ask({ op: "tables", action: "remove", table: table.id });
      return (await ask({ op: "tables", action: "list" })).tables?.filter((each) => each.name.startsWith(wanted)).length ?? -1;
    }, name);
    check("itsTableIsRemoved", left === 0, left);
  }
  check("noPageErrors", errors.length === 0, errors.join(" | "));
  await browser.close();
  finish();
}
