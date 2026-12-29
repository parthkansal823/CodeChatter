// Accessibility: axe's WCAG 2.2 AA rules on every kind of page, in light and dark, on a desktop and a phone. Monaco, xterm and
// draw.io are other people's, with their own accessibility work, so what's inside them is left out; everything around them isn't.
//   node test/a11y.e2e.mjs                 (from apps/web, with the dev stack running)
//   A11Y_OUT=path.json keeps every finding in full. A11Y_ONLY=light, dark or phone does that part (they can run side by side).
import { readdirSync, readFileSync, writeFileSync } from "node:fs";

import { BASE, ROOM, check, finish, launch, sleep, openApp } from "./browser.mjs";

// axe-core comes with eslint-plugin-jsx-a11y: read from where pnpm keeps it, rather than adding a package for a test.
const STORE = new URL("../../../node_modules/.pnpm/", import.meta.url);
const AXE = readFileSync(new URL(`${readdirSync(STORE).find((name) => name.startsWith("axe-core@"))}/node_modules/axe-core/axe.min.js`, STORE), "utf8");

const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const THEIRS = [".monaco-editor", ".xterm", "iframe", "nextjs-portal"];
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const report = [];

async function audit(page, name) {
  await page.evaluate(AXE);
  const found = await page.evaluate(
    async ({ tags, theirs }) => {
      const present = theirs.filter((selector) => document.querySelector(selector));
      const result = await window.axe.run({ include: [document], exclude: present.map((selector) => [selector]) }, { runOnly: { type: "tag", values: tags }, resultTypes: ["violations"] });
      return result.violations.map((rule) => ({
        id: rule.id,
        impact: rule.impact,
        help: rule.help,
        nodes: rule.nodes.map((node) => ({ target: node.target.join(" "), html: node.html.slice(0, 220), why: (node.failureSummary ?? "").split("\n").slice(1, 3).join(" ").trim().slice(0, 260) })),
      }));
    },
    { tags: TAGS, theirs: THEIRS },
  );
  report.push({ name, violations: found });
  check(name, found.length === 0, found.map((rule) => `${rule.id}×${rule.nodes.length}: ${rule.nodes.slice(0, 3).map((node) => `${node.why} in ${node.html.replace(/ class="[^"]*"/, "").slice(0, 120)}`).join("; ")}`).join(", "));
}

// Down the page and back, so what fades in as it's scrolled to has finished: halfway through a fade, text is paler than it ends up.
async function settle(page) {
  await page.waitForLoadState("load");
  await page.evaluate(async () => {
    for (let y = 0; y < document.documentElement.scrollHeight; y += 500) {
      window.scrollTo(0, y);
      await new Promise((resolve) => setTimeout(resolve, 60));
    }
    window.scrollTo(0, 0);
  });
  await sleep(1500);
  // Text that's still fading in has less contrast than it will have.
  await page.waitForFunction(() => document.getAnimations().every((one) => one.playState !== "running" || one.effect?.getComputedTiming().iterations === Infinity), null, { timeout: 5000 }).catch(() => {});
}

async function visit(page, path, name) {
  try {
    await page.goto(`${BASE}${path}`);
    await settle(page);
    await audit(page, name);
  } catch (error) {
    check(name, false, `couldn't open: ${String(error).slice(0, 160)}`);
  }
}

async function step(page, name, act) {
  try {
    await act();
    await sleep(900);
    await audit(page, name);
  } catch (error) {
    check(name, false, `couldn't open: ${String(error).slice(0, 160)}`);
  }
}

/** The Databases console with a small PostgreSQL stood in for: its rows, a row to edit, a table's structure, the diagram and the query editor. */
async function auditDatabases(page, name) {
  const column = (name, type, more = {}) => ({ name, type, nullable: false, ...more });
  const tables = [
    { name: "customers", rows: 2, columns: [column("id", "integer", { key: true }), column("name", "character varying(80)"), column("city", "text", { nullable: true })], indexes: [{ name: "customers_pkey", columns: "id", unique: true }] },
    { name: "orders", rows: 1200, about: true, columns: [column("id", "integer", { key: true, auto: true }), column("customer_id", "integer", { references: { table: "customers", column: "id" } }), column("status", "text", { default: "'new'::text" })], indexes: [] },
    { name: "recent", detail: "view", rows: null, columns: [column("id", "integer")], indexes: [] },
  ];
  const rows = { results: [{ type: "rows", columns: ["id", "customer_id", "status"], rows: [["1", "2", "new"], ["2", "1", null]], truncated: true }], error: null, ms: 12, query: 'select * from "orders"' };
  await page.route("**/api/rooms/*/databases", (route) => route.fulfill({ json: [{ kind: "postgres", state: "running" }, { kind: "redis", state: "failed", detail: "It didn't start in time." }] }));
  await page.route("**/api/rooms/*/databases/postgres/schema", (route) => route.fulfill({ json: { tables } }));
  await page.route("**/api/rooms/*/databases/postgres/preview", (route) => route.fulfill({ json: rows }));
  await page.route("**/api/rooms/*/databases/postgres/query", (route) => route.fulfill({ json: { results: [{ type: "message", text: "INSERT 0 1" }, rows.results[0]], error: 'relation "x" does not exist', ms: 31 } }));
  await openApp(page, "Databases");
  await step(page, `${name}, databases running and not`, () => page.getByRole("listitem", { name: "PostgreSQL 18" }).getByRole("button", { name: "Open" }).waitFor({ timeout: 15_000 }));
  await page.getByRole("listitem", { name: "PostgreSQL 18" }).getByRole("button", { name: "Open" }).click();
  await step(page, `${name}, a database's tables`, () => page.getByRole("button", { name: "Columns of orders" }).click());
  await page.getByRole("complementary", { name: "Tables" }).getByRole("button", { name: "orders", exact: true }).click();
  await step(page, `${name}, a table's rows`, () => page.getByRole("checkbox", { name: "Select row 1" }).click());
  await step(page, `${name}, a row to edit`, () => page.getByRole("button", { name: "Edit row 1", exact: true }).click());
  await page.keyboard.press("Escape");
  await step(page, `${name}, a filter to add`, () => page.getByRole("button", { name: "Filter", exact: true }).click());
  await page.keyboard.press("Escape");
  await step(page, `${name}, a table's structure`, () => page.getByRole("tab", { name: "Structure" }).click());
  await step(page, `${name}, the tables' diagram`, async () => {
    await page.getByRole("tab", { name: "Diagram" }).click();
    await page.getByRole("img", { name: /^Diagram preview/ }).waitFor({ timeout: 30_000 });
  });
  await step(page, `${name}, a query's results`, async () => {
    await page.getByRole("tab", { name: "Query", exact: true }).click();
    await page.getByRole("button", { name: "Run query" }).click();
    await page.getByRole("region", { name: "Results" }).getByRole("alert").waitFor({ timeout: 15_000 });
  });
  await step(page, `${name}, past queries`, () => page.getByRole("button", { name: "Past queries" }).click());
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Back to databases" }).click();
  await page.unroute("**/api/rooms/*/databases");
  for (const path of ["schema", "preview", "query"]) await page.unroute(`**/api/rooms/*/databases/postgres/${path}`);
}

const { browser, signIn } = await launch();
const themed = (context, theme) => context.addInitScript((value) => localStorage.setItem("theme", value), theme);
const PUBLIC = ["/", "/sign-in", "/sign-in?sso=nobody.example", "/sign-up", "/forgot-password", "/reset-password?token=none", "/verify-email", "/two-factor", "/invite/none", "/interview/none"];
const SIGNED_IN = ["/dashboard", "/explore", "/new", "/interviews", "/interviews?tab=assessments", "/interviews/new", "/interviews/questions/new", "/orgs/new", "/settings", "/settings/account", "/settings/preferences", "/settings/agents", "/settings/members", "/settings/audit", "/settings/policies", "/settings/ai", "/settings/usage", "/settings/webhooks", "/settings/sso", "/settings/export", "/admin"];

const only = process.env.A11Y_ONLY;

try {
  for (const theme of ["light", "dark"].filter((one) => !only || one === only)) {
    const outside = await browser.newContext({ viewport: DESKTOP, colorScheme: theme });
    await themed(outside, theme);
    const out = await outside.newPage();
    for (const path of PUBLIC) await visit(out, path, `${theme} ${path}`);
    await outside.close();

    const { context, page } = await signIn("test1@codechatter.local", DESKTOP);
    await themed(context, theme);
    for (const path of SIGNED_IN) await visit(page, path, `${theme} ${path}`);
    await page.goto(`${BASE}/admin`);
    await settle(page);
    await step(page, `${theme} /admin, the log`, () => page.getByRole("tab", { name: "Log", exact: true }).click());
    await page.goto(`${BASE}/dashboard`);
    await settle(page);
    await step(page, `${theme} /dashboard, Join`, () => page.getByRole("button", { name: "Join", exact: true }).click());
    await page.keyboard.press("Escape");

    // The room: the parts people live in.
    await page.goto(`${BASE}/rooms/${ROOM}`);
    await page.getByRole("tree", { name: "Files" }).waitFor({ timeout: 60_000 });
    await settle(page);
    await audit(page, `${theme} room`);
    if (theme === "light") {
      // What axe can't check: open files can be reached and closed from the keyboard. The second is this test's own: a fresh room has only its README.
      const files = page.getByRole("tree", { name: "Files" }).locator('[role="treeitem"]:not([aria-expanded])');
      const second = `a11y-${Date.now().toString(36)}.txt`;
      await files.nth(0).click();
      await page.getByRole("button", { name: "New file", exact: true }).click();
      await page.getByPlaceholder("name.ext").fill(second);
      await page.getByPlaceholder("name.ext").press("Enter");
      await page.getByRole("tab", { name: new RegExp(second) }).waitFor({ timeout: 15_000 });
      const openFiles = page.getByRole("tablist", { name: "Open files" }).getByRole("tab");
      const before = await openFiles.count();
      const selected = () => page.getByRole("tablist", { name: "Open files" }).getByRole("tab", { selected: true }).getAttribute("title");
      const from = await selected();
      await page.getByRole("tablist", { name: "Open files" }).getByRole("tab", { selected: true }).focus();
      await page.keyboard.press("ArrowLeft");
      await sleep(300);
      check("arrowKeysMoveBetweenOpenFiles", (await selected()) !== from, from);
      check("focusMovesWithThem", await page.evaluate(() => document.activeElement?.getAttribute("role") === "tab" && document.activeElement?.getAttribute("aria-selected") === "true"));
      await page.keyboard.press("Delete");
      await sleep(300);
      check("deleteClosesAnOpenFile", (await openFiles.count()) === before - 1, `${before} then ${await openFiles.count()}`);
      await page.getByRole("tablist", { name: "Open files" }).getByRole("tab", { selected: true }).focus();
      await page.keyboard.press("Enter");
      await sleep(300);
      check("enterGoesIntoTheFile", await page.evaluate(() => Boolean(document.activeElement?.closest(".monaco-editor"))));
      const made = files.filter({ hasText: second });
      await made.focus();
      await made.press("Delete");
      await made.waitFor({ state: "detached", timeout: 10_000 });
    }
    // A status in words and on the pictures, then choosing one. It's gone again whatever the next lines find.
    const status = (data) => page.request.put(`${BASE}/api/me/status`, { data, headers: { origin: BASE } });
    await status({ kind: "dnd", message: "Heads down on the release" });
    try {
      await step(page, `${theme} room, People with a status`, () => page.getByTitle("Who's here").click());
      await step(page, `${theme} room, choosing a status`, () => page.getByRole("button", { name: "Set your status" }).click());
      await page.keyboard.press("Escape");
    } finally {
      await status({ kind: "available" });
    }
    await step(page, `${theme} room, Share`, () => page.getByRole("button", { name: "Share" }).click());
    await page.keyboard.press("Escape");
    await step(page, `${theme} room, the apps list`, () => page.getByRole("navigation", { name: "Panels" }).getByRole("button", { name: "Apps", exact: true }).click());
    await page.keyboard.press("Escape");
    await step(page, `${theme} room, More`, () => page.getByRole("button", { name: "More", exact: true }).click());
    await page.keyboard.press("Escape");
    const sidePanel = page.getByRole("tablist", { name: "Side panel" });
    if (!(await sidePanel.isVisible().catch(() => false))) await page.getByRole("button", { name: /side panel|chat/i }).first().click().catch(() => {});
    for (const tab of await sidePanel.getByRole("tab").allInnerTexts()) {
      const label = tab.trim().replace(/\d+$/, "").trim();
      await step(page, `${theme} room, ${label} panel`, () => sidePanel.getByRole("tab", { name: new RegExp(`^${label}`) }).click());
    }
    const panelTabs = page.getByRole("tablist", { name: "Panel" });
    const openPanel = page.getByRole("button", { name: "Output and terminals", exact: true });
    // Not a click: in development, Next's own badge sits on top of this button.
    if (await openPanel.count()) await openPanel.dispatchEvent("click");
    await page.getByRole("button", { name: "Hide output and terminals" }).waitFor({ timeout: 10_000 });
    for (const tab of ["Output", "Problems", "Tests", "Ports"]) {
      await step(page, `${theme} room, ${tab} tab`, () => panelTabs.getByRole("tab", { name: new RegExp(`^${tab}`) }).click());
    }
    await step(page, `${theme} room, a terminal`, () => page.getByRole("button", { name: "New terminal" }).click());
    for (const app of ["Docs", "API", "Tasks", "Tours", "Analysis", "Prompts", "MCP", "Databases", "Lakehouse", "Flow", "Automations", "Pipelines", "Design", "Whiteboard", "Diagrams"]) {
      await step(page, `${theme} room, ${app}`, () => openApp(page, app));
    }
    await auditDatabases(page, `${theme} room`);
    // The automations' connections: one listed (it didn't work) and the form to add one open. The list is stood in for.
    await page.route("**/api/rooms/*/automations/connections", (route) =>
      route.request().method() === "GET"
        ? route.fulfill({ json: [{ name: "room-db", piece: "@activepieces/piece-postgres", type: "CUSTOM_AUTH", shown: { host: "postgres", port: 5432 }, createdBy: { id: "u", name: "Test" }, createdAt: 1794037625000, updatedAt: 1794037625000, lastTest: { valid: false, error: "password authentication failed", at: 1794037625000 } }] })
        : route.continue(),
    );
    await openApp(page, "Automations");
    await page.getByRole("region", { name: "Automations", exact: true }).getByRole("button", { name: "Connections", exact: true }).click({ timeout: 60_000 });
    await page.getByRole("dialog", { name: "Connections" }).getByRole("button", { name: "Add a connection" }).click();
    await step(page, `${theme} room, the automations' connections`, () => page.getByRole("dialog", { name: "Connections" }).getByRole("form", { name: "Add a connection" }).waitFor({ timeout: 15_000 }));
    await page.keyboard.press("Escape");
    // The room's variables, stood in for, with a name typed wrong.
    await page.route("**/api/rooms/*/automations/variables", (route) => (route.request().method() === "GET" ? route.fulfill({ json: [{ name: "BASE_URL", value: "https://staging.example.com", by: "Test", at: 1794037625000 }] }) : route.continue()));
    await page.getByRole("region", { name: "Automations", exact: true }).getByRole("button", { name: "Variables", exact: true }).click();
    await page.getByRole("dialog", { name: "Variables" }).getByRole("textbox", { name: "Name" }).fill("bad name");
    await step(page, `${theme} room, the automations' variables`, () => page.getByRole("dialog", { name: "Variables" }).getByRole("listitem", { name: "Variable BASE_URL" }).waitFor({ timeout: 15_000 }));
    await page.keyboard.press("Escape");
    // A prompt with its answers: the tool's empty screen says little. The model is stood in for, and the prompt is deleted.
    await page.route("**/api/rooms/*/ai/prompt", (route) => {
      const events = [{ type: "delta", text: "An answer." }, { type: "done", stop: "end", usage: { inputTokens: 5, outputTokens: 5, estimated: true }, timing: { firstMs: 200, totalMs: 900 } }];
      return route.fulfill({ status: 200, contentType: "text/event-stream", body: events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("") });
    });
    await openApp(page, "Prompts");
    const prompts = page.getByRole("region", { name: "Prompts" });
    await prompts.getByRole("button", { name: "New prompt" }).first().click();
    await prompts.getByRole("button", { name: "Run", exact: true }).click();
    await step(page, `${theme} room, a prompt and its answers`, () => prompts.getByRole("region", { name: "Runs" }).waitFor({ timeout: 15_000 }));
    // Its evals, with a result open. promptfoo is stood in for too.
    await page.route("**/api/rooms/*/evals", (route) => {
      const body = route.request().postDataJSON();
      const cell = { caseId: body.cases[0].id, columnId: body.columns[0].id, pass: false, error: null, output: "An answer.", failed: [{ type: "contains", value: "Paris", reason: "Expected output to contain Paris" }], latencyMs: 900, inputTokens: 5, outputTokens: 5 };
      return route.fulfill({ status: 200, contentType: "application/x-ndjson", body: `${JSON.stringify({ type: "done", report: { cells: [cell], passed: 0, failed: 1, errors: 0, inputTokens: 5, outputTokens: 5, ms: 900 } })}\n` });
    });
    await prompts.getByRole("button", { name: "Test it" }).click();
    await prompts.getByRole("button", { name: "Add a test case" }).click();
    await prompts.getByLabel("What check 1 in Case 1 looks for").fill("Paris");
    await prompts.getByRole("button", { name: "Run evals" }).click();
    await prompts.getByRole("region", { name: "Results" }).getByRole("button", { name: "Fail", exact: true }).click();
    await step(page, `${theme} room, a prompt's evals and a result`, () => prompts.getByRole("region", { name: "This result" }).waitFor({ timeout: 15_000 }));
    await prompts.getByRole("button", { name: "Delete this prompt" }).click();
    await prompts.getByRole("button", { name: "Delete", exact: true }).click();
    // The room's AI calls, with one open. The list is stood in for.
    const call = (over) => ({ id: "a", at: "2026-11-07T10:00:00.000Z", source: "chat", mode: "tutor", by: "Test", mine: true, model: "m", status: "ok", error: null, inputTokens: 5, outputTokens: 5, estimated: true, firstMs: 100, totalMs: 900, input: [{ role: "user", content: "Hi" }], output: "Hello", hidden: false, ...over });
    await page.route("**/api/rooms/*/ai/traces", (route) => route.fulfill({ json: [call({}), call({ id: "b", status: "error", error: "It broke." })] }));
    await prompts.getByRole("button", { name: "AI calls" }).click();
    await prompts.getByRole("group", { name: "The calls" }).getByRole("row").nth(1).getByRole("button").click();
    await step(page, `${theme} room, the AI calls and one open`, () => prompts.getByRole("region", { name: "This call" }).waitFor({ timeout: 15_000 }));
    // Ask the codebase, with what it read showing. The search and the model are stood in for.
    await page.route("**/api/rooms/*/ai/retrieve", (route) => route.fulfill({ json: { passages: [{ path: "README.md", start: 1, end: 2, name: "", text: "# Hello", score: 0.03, found: "both" }], index: { files: 1, chunks: 1, changed: 0, embedded: 0, waiting: 0, ms: 1, model: null }, note: "Searched by words only: this server has no embedding model." } }));
    await page.route("**/api/rooms/*/ai/chat", (route) => {
      const events = [{ type: "delta", text: "See `README.md:1` and `README.md:50`." }, { type: "done", stop: "end", usage: { inputTokens: 5, outputTokens: 5, estimated: false } }];
      return route.fulfill({ status: 200, contentType: "text/event-stream", body: events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("") });
    });
    await sidePanel.getByRole("tab", { name: /^AI/ }).click();
    await page.getByRole("combobox", { name: "AI mode" }).click();
    await page.getByRole("option", { name: "Ask the codebase" }).click();
    const question = page.getByPlaceholder("Where do we handle failed logins?");
    await question.fill("Where is it?");
    await question.press("Enter");
    await page.getByText(/What it read/).waitFor({ timeout: 15_000 });
    await step(page, `${theme} room, what the AI read`, () => page.getByText(/What it read/).click());
    await page.getByRole("button", { name: "New conversation" }).click();
    // The Lakehouse tool with a table and its versions, and runs. What it reads is stood in for.
    await page.route("**/api/rooms/*/lakehouse", (route) => {
      const { op } = route.request().postDataJSON();
      const answers = {
        overview: { tables: [{ name: "gold", version: 1, versions: 2, rows: 2, columns: [{ name: "city", type: "VARCHAR" }, { name: "total", type: "DOUBLE" }], bytes: 4096, at: 1794037625000, problem: null }] },
        history: { commits: [{ version: 1, at: 1794037625000, operation: "UPDATE", rowsWritten: null, rowsChanged: 1, engine: "Spark" }, { version: 0, at: 1794037600000, operation: "WRITE", rowsWritten: 2, rowsChanged: null, engine: "Spark" }] },
        preview: { table: "gold", version: null, columns: ["city", "total"], rows: [["Pune", "10"], ["Agra", null]], truncated: false },
        runs: { runs: [{ id: "r", name: "first", experiment: "e", status: "FINISHED", at: 1794037625000, ms: 10, params: { alpha: "0.5" }, metrics: { rmse: 0.1 } }] },
      };
      return route.fulfill({ json: answers[op] });
    });
    await openApp(page, "Lakehouse");
    const lakehouse = page.getByRole("region", { name: "Lakehouse" });
    await step(page, `${theme} room, a lakehouse table and its versions`, () => lakehouse.getByRole("group", { name: "Versions of gold" }).waitFor({ timeout: 15_000 }));
    await lakehouse.getByRole("button", { name: "Experiments" }).click();
    await step(page, `${theme} room, a lakehouse's runs`, () => lakehouse.getByRole("group", { name: "MLflow runs" }).waitFor({ timeout: 15_000 }));
    // Pipelines: a run in every state a stage can be in, one that asks, a failed step's output, and one whose file has a mistake. What the sandbox says is stood in for.
    const pipelineStep = (name, state, more = {}) => ({ name, run: `npm run ${name}`, optional: false, state, startedAt: ["waiting", "skipped"].includes(state) ? null : 1794037625000, finishedAt: 1794037628000, tries: 1, message: null, ...more });
    const pipelineStage = (name, state, steps, more = {}) => ({ name, ask: null, answer: null, last: false, state, startedAt: 1794037625000, finishedAt: 1794037628000, steps, ...more });
    const pipelineRun = (id, state, more = {}) => ({ id, path: "pipelines/check.yaml", name: "Check", state, by: "Test One", trigger: "manual", queuedAt: 1794037625000, startedAt: 1794037625000, finishedAt: 1794037630000, message: null, ...more });
    const pipelineStarts = { schedule: "0 2 * * *", timezone: "UTC", commit: true, push: false, files: null, chat: null };
    const failedRun = {
      ...pipelineRun("20261107-101500-aaaaaa", "failed", { message: "“Check” failed: exit code 2." }),
      stopping: null,
      stages: [
        pipelineStage("Install", "succeeded", [pipelineStep("Install", "succeeded", { kept: { files: 12, bytes: 34567, problem: null } })]),
        pipelineStage("Check", "failed", [pipelineStep("lint", "warned", { optional: true, message: "It ended with exit code 1.", kept: { files: 0, bytes: 0, problem: "There was nothing to keep at reports." } }), pipelineStep("types", "failed", { message: "It ended with exit code 2.", tries: 2 }), pipelineStep("style", "stopped")]),
        pipelineStage("Go live", "skipped", [pipelineStep("ship", "skipped")], { ask: "Put it live?", when: ["manual"], startedAt: null, finishedAt: null }),
        pipelineStage("Clean up", "succeeded", [pipelineStep("clean", "succeeded")], { last: true }),
      ],
    };
    const askingRun = { ...failedRun, ...pipelineRun("20261107-102000-bbbbbb", "asking", { finishedAt: null, trigger: "commit" }), stages: [pipelineStage("Test", "succeeded", [pipelineStep("test", "succeeded")]), pipelineStage("Go live", "asking", [pipelineStep("ship", "waiting")], { ask: "Put it live?", finishedAt: null })] };
    let pipelineAsks = false;
    await page.route("**/api/rooms/*/pipelines", (route) => {
      const { op, id } = route.request().postDataJSON();
      const last = pipelineRun(failedRun.id, "failed");
      const answers = {
        list: { more: 0, pipelines: [{ path: "pipelines/check.yaml", name: "Check", problem: null, on: pipelineStarts, stages: [], last }, { path: "pipelines/broken.yaml", name: "broken", problem: "“Test” can’t have “rnu”.", on: null, stages: [], last: null }] },
        status: { running: pipelineAsks ? askingRun : null, waiting: [], last: pipelineAsks ? pipelineRun(askingRun.id, "asking") : last },
        runs: { runs: [...(pipelineAsks ? [pipelineRun(askingRun.id, "asking", { trigger: "commit" })] : []), last, pipelineRun("20261107-100000-cccccc", "warned", { trigger: "schedule" }), pipelineRun("20261107-090000-dddddd", "stopped"), pipelineRun("20261107-080000-eeeeee", "lost")] },
        run: id === askingRun.id ? askingRun : failedRun,
        log: { text: "src/a.ts:3:1 - error TS2322\n", from: 40, next: 68, size: 68 },
      };
      return route.fulfill({ json: answers[op] });
    });
    await page.route("**/api/rooms/*/pipelines/starts", (route) => route.fulfill({ json: [{ path: "pipelines/check.yaml", enabled: true, on: { ...pipelineStarts, commit: false }, by: null, nextRunAt: 1794100000000, lastRunAt: null, problem: "It was set off too often." }] }));
    await openApp(page, "Pipelines");
    const pipelines = page.getByRole("region", { name: "Pipelines", exact: true });
    await step(page, `${theme} room, a pipeline's failed run`, () => pipelines.getByText("error TS2322", { exact: false }).waitFor({ timeout: 20_000 }));
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/a11y-pipelines-${theme}.png` });
    pipelineAsks = true;
    await step(page, `${theme} room, a pipeline asking`, () => pipelines.getByRole("button", { name: "Yes, go on" }).waitFor({ timeout: 20_000 }));
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/a11y-pipelines-asks-${theme}.png` });
    await pipelines.getByRole("button", { name: /^broken/ }).click();
    await step(page, `${theme} room, a pipeline with a mistake`, () => pipelines.getByText("Its file can’t be read").waitFor({ timeout: 10_000 }));
    // The Flow tool: its chart with each kind of result, a dataset's rows, profile and checks, a recipe, a new recipe and a failed build. What dbt says is stood in for.
    const ran = (status, failures = null, message = null) => ({ status, at: 1794037625000, ms: 12, failures, message });
    const flowDataset = (name, over) => ({ id: `model.p.${name}`, kind: "model", name, language: "sql", file: `flow/models/${name}.sql`, description: "", materialized: "table", dependsOn: [], result: ran("success"), changed: false, ...over });
    const flowLive = { state: "failed", id: "20261107-1", by: "Test One", startedAt: 1794037625000, finishedAt: 1794037630000, nodes: {}, counts: { done: 3, warned: 1, failed: 1, skipped: 1 }, message: "It stopped.", log: ["1 of 2 OK", "2 of 2 ERROR"] };
    await page.route("**/api/rooms/*/flow", (route) => {
      const { op } = route.request().postDataJSON();
      const answers = {
        graph: {
          project: { path: "flow", name: "orders", others: 1 },
          problem: "Parsing Error in schema.yml",
          live: flowLive,
          datasets: [
            flowDataset("raw", { id: "seed.p.raw", kind: "seed", language: null, file: "flow/seeds/raw.csv", materialized: "seed" }),
            flowDataset("clean", { dependsOn: ["seed.p.raw"], description: "One row for each order." }),
            flowDataset("totals", { dependsOn: ["model.p.clean"], language: "python", result: ran("error", null, "It went wrong.") }),
            flowDataset("after", { dependsOn: ["model.p.totals"], result: ran("skipped") }),
            flowDataset("unbuilt", { dependsOn: ["model.p.clean"], result: null }),
            flowDataset("shop.orders", { id: "source.p.shop.orders", kind: "source", language: null, materialized: null, result: null }),
          ],
          checks: [
            { id: "test.p.a", name: "a", rule: "not_null", column: "amount", values: null, severity: "warn", of: "model.p.clean", file: "flow/models/schema.yml", result: ran("warn", 1) },
            { id: "test.p.b", name: "clean__city__unique", rule: null, column: null, values: null, severity: "error", of: "model.p.clean", file: "flow/tests/clean__city__unique.sql", result: ran("pass", 0) },
            { id: "test.p.c", name: "never_run", rule: null, column: null, values: null, severity: "error", of: "model.p.clean", file: "flow/tests/never_run.sql", result: null },
          ],
        },
        status: flowLive,
        runs: { runs: [{ ...flowLive, log: undefined }] },
        run: flowLive,
        preview: { name: "clean", columns: ["city", "amount"], types: ["VARCHAR", "DOUBLE"], rows: [["Pune", "10"], ["Agra", null]], truncated: false, built: true },
        failures: { name: "test.p.a", columns: ["city", "amount"], types: ["VARCHAR", "DOUBLE"], rows: [["Agra", null]], truncated: false, built: true },
        profile: { name: "clean", built: true, rows: 2, columns: [{ name: "city", type: "VARCHAR", nulls: 0, distinct: 2, min: "Agra", max: "Pune", mean: null, std: null, q25: null, q50: null, q75: null, top: [{ value: "Pune", count: 1 }] }, { name: "amount", type: "DOUBLE", nulls: 50, distinct: 1, min: "10", max: "10", mean: "10", std: null, q25: "10", q50: "10", q75: "10", top: [] }] },
      };
      return route.fulfill({ json: answers[op] });
    });
    await openApp(page, "Flow");
    const flow = page.getByRole("region", { name: "Flow" });
    const flowDetails = flow.getByRole("complementary", { name: "Details" });
    await step(page, `${theme} room, the Flow chart and a failed build`, () => flow.getByRole("button", { name: /^Dataset clean,/ }).waitFor({ timeout: 20_000 }));
    await flow.getByRole("button", { name: /^Dataset clean,/ }).click();
    await step(page, `${theme} room, a dataset's rows`, () => flowDetails.getByRole("group", { name: "Rows of clean" }).waitFor({ timeout: 15_000 }));
    await flowDetails.getByRole("button", { name: "Profile" }).click();
    await step(page, `${theme} room, a dataset's profile`, () => flowDetails.getByRole("region", { name: "Its profile" }).waitFor({ timeout: 15_000 }));
    await flowDetails.getByRole("button", { name: /^Checks/ }).click();
    await flowDetails.getByRole("button", { name: /^The rows that broke/ }).click();
    await step(page, `${theme} room, a dataset's checks and the rows that broke one`, () => flowDetails.getByRole("group", { name: /^Rows of amount/ }).waitFor({ timeout: 15_000 }));
    await flowDetails.getByRole("button", { name: "Add a check" }).click();
    await step(page, `${theme} room, adding a check`, () => flowDetails.getByRole("form", { name: "Add a check" }).waitFor({ timeout: 5000 }));
    await flowDetails.getByRole("button", { name: "Cancel" }).click();
    await flow.getByRole("button", { name: /^Python recipe that makes totals/ }).click();
    await step(page, `${theme} room, a recipe that failed`, () => flowDetails.getByRole("region", { name: "The recipe for totals" }).waitFor({ timeout: 5000 }));
    await flow.getByRole("button", { name: /^Dataset clean,/ }).click();
    await flowDetails.getByRole("button", { name: "New recipe from this" }).click();
    await step(page, `${theme} room, a new recipe`, () => flowDetails.getByRole("form", { name: "New recipe" }).getByLabel("Column", { exact: true }).waitFor({ timeout: 15_000 }));
    await flowDetails.getByRole("form", { name: "New recipe" }).getByLabel("What it does").selectOption("automl");
    await step(page, `${theme} room, an AutoML recipe`, () => flowDetails.getByRole("form", { name: "New recipe" }).getByLabel("Column to predict").waitFor({ timeout: 5000 }));
    await page.unroute("**/api/rooms/*/flow");
    // An API import's preview. Nothing is added: it's cancelled.
    await openApp(page, "API");
    await page.getByRole("button", { name: "Import", exact: true }).first().click();
    const importing = page.getByRole("dialog", { name: "Import", exact: true });
    await importing.getByRole("textbox", { name: "cURL command or API document", exact: true }).fill(JSON.stringify({ openapi: "3.1.0", info: { title: "Audit", version: "1" }, servers: [{ url: "https://api.example.test" }], paths: { "/things/{id}": { get: { summary: "A thing", tags: ["Things"], security: [{ Bearer: [] }] } } }, components: { securitySchemes: { Bearer: { type: "http", scheme: "bearer" } } } }));
    await step(page, `${theme} room, an API import's preview`, () => importing.getByRole("region", { name: "Import preview", exact: true }).waitFor({ timeout: 10_000 }));
    await importing.getByRole("button", { name: "Cancel", exact: true }).click();
    // The Research layout: a paper with problems in its build, and references. What LaTeX says is stood in for, and the files are deleted.
    await page.route("**/api/rooms/*/latex", (route) => route.fulfill({ json: { file: `a11y_paper_${theme}.tex`, built: true, ok: false, at: 1794037625000, ms: 900, pages: 3, bytes: 1000, pdfAt: null, overfull: 1, log: "This is pdfTeX.", problems: [{ severity: "error", file: `a11y_paper_${theme}.tex`, line: 2, message: "Undefined control sequence.", context: "\\oops" }, { severity: "warning", file: null, line: null, message: "No \\author given", context: null }] } }));
    await page.getByRole("button", { name: "Close API Studio", exact: true }).click();
    const auditFiles = page.getByRole("tree", { name: "Files" });
    for (const [name, text] of [[`a11y_refs_${theme}.bib`, "@book{knuth, title = {The TeXbook}, author = {Knuth, Donald E.}, year = {1984}, publisher = {Addison-Wesley}}"], [`a11y_paper_${theme}.tex`, "\\documentclass{article}\\begin{document}Hello.\\end{document}"]]) {
      // Left by runs that stopped halfway. Several of one name are told apart by a number, and each takes the name of the one before it.
      const left = auditFiles.getByRole("treeitem", { name: new RegExp(`^${name.replace(".", "\\.")}`) });
      for (let tries = 0; tries < 20 && (await left.count()); tries += 1) {
        await left.first().focus();
        await page.keyboard.press("Delete");
        await sleep(400);
      }
      await page.getByRole("button", { name: "New file" }).click();
      await page.getByPlaceholder("name.ext").fill(name);
      await page.getByPlaceholder("name.ext").press("Enter");
      await page.getByRole("tab", { name: new RegExp(name.replace(".", "\\.")) }).waitFor({ timeout: 15_000 });
      await sleep(400);
      await page.locator(".monaco-editor .view-lines").first().click();
      await page.keyboard.insertText(text);
      await sleep(400);
    }
    await page.getByRole("button", { name: /^Code layout/ }).click();
    await step(page, `${theme} room, the Research layout with a paper's problems`, () => page.getByRole("region", { name: "PDF" }).getByRole("list", { name: "Problems in the build" }).waitFor({ timeout: 15_000 }));
    await page.getByRole("region", { name: "PDF" }).getByRole("button", { name: "What LaTeX said" }).click();
    await step(page, `${theme} room, what LaTeX said`, () => page.getByRole("region", { name: "PDF" }).getByLabel("What LaTeX said", { exact: true }).last().waitFor({ timeout: 5000 }));
    await step(page, `${theme} room, the References tool`, async () => {
      await page.getByRole("tablist", { name: "Side panel" }).getByRole("tab", { name: "References" }).click();
      await page.getByRole("region", { name: "References" }).getByRole("list", { name: "References in this room" }).waitFor({ timeout: 15_000 });
    });
    await page.getByRole("button", { name: /^Research layout/ }).click();
    await page.getByRole("region", { name: "PDF" }).getByRole("button", { name: "Close the PDF" }).click();
    for (const name of [`a11y_refs_${theme}.bib`, `a11y_paper_${theme}.tex`]) {
      await auditFiles.getByRole("treeitem", { name: new RegExp(`^${name.replace(".", "\\.")}`) }).focus();
      await page.keyboard.press("Delete");
      await sleep(500);
    }
    await page.unroute("**/api/rooms/*/latex");
    // The numbers under an Explain this data answer, from a conversation already in this browser.
    const numbers = { engine: "DuckDB 1.5.6", rows: 3, duplicates: 1, columns: [{ name: "age", type: "BIGINT", nullPercent: 0, unique: 3, min: "1", max: "9", mean: "4", std: "2", q25: "2", q50: "3", q75: "6", outliers: 0, top: [] }], correlations: [{ a: "age", b: "pay", r: 0.9 }] };
    await page.evaluate(([room, summary]) => sessionStorage.setItem(`cc-ai:${room}`, JSON.stringify({ mode: "data", entries: [{ id: "q", role: "user", content: "Explain this data.", mode: "data" }, { id: "a", role: "assistant", content: "An answer.", mode: "data", status: "done", numbers: summary }] })), [ROOM, numbers]);
    await page.reload();
    await settle(page);
    if (!(await sidePanel.isVisible().catch(() => false))) await page.getByRole("button", { name: "AI", exact: true }).click();
    await sidePanel.getByRole("tab", { name: /^AI/ }).click();
    await step(page, `${theme} room, the numbers an answer was given`, () => page.getByText(/The numbers it was given/).click());
    await context.close();
  }

  if (!only || only === "phone") {
    // Phones: where layouts hide things, in one theme.
    const outside = await browser.newContext({ viewport: PHONE, colorScheme: "light" });
    await themed(outside, "light");
    const out = await outside.newPage();
    for (const path of ["/", "/sign-in", "/sign-up"]) await visit(out, path, `phone ${path}`);
    await outside.close();
    const { context, page } = await signIn("test1@codechatter.local", PHONE);
    await themed(context, "light");
    for (const path of ["/dashboard", "/interviews", "/settings", "/settings/account", "/settings/members"]) await visit(page, path, `phone ${path}`);
    await page.goto(`${BASE}/rooms/${ROOM}`);
    await settle(page);
    await sleep(2000);
    await audit(page, "phone room");
    await context.close();
  }
} catch (error) {
  check("noUnexpectedError", false, String(error).slice(0, 300));
} finally {
  if (process.env.A11Y_OUT) writeFileSync(process.env.A11Y_OUT, JSON.stringify(report, null, 1));
  await browser.close();
}
finish();
