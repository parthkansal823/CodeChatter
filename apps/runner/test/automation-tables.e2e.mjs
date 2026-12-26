// The room's data tables (n8n's Data Tables), the whole way, in E2ETST's sandbox by Activepieces' real engine: a table made from the tool, the built-in
// Data table step adding, getting, changing, adding or changing, and removing rows in one run, what's wrong said (a value that isn't its column's, a
// table that isn't there, removing without saying which), and the tool reading, changing and removing rows, columns and the table. It removes what it made.
//   node --env-file=../../.env test/automation-tables.e2e.mjs        (from apps/runner, with the dev stack running)
import { signServiceToken } from "@codechatter/auth/service-token";
import { createFileAtPath, filesDocName, findByPath, trash } from "@codechatter/workspace-model";
import { HocuspocusProvider, HocuspocusProviderWebsocket } from "@hocuspocus/provider";
import WebSocket from "ws";
import * as Y from "yjs";

const BASE = process.env.APP_URL ?? "http://localhost:8080";
const ROOM = "E2ETST";
const COLLAB = process.env.COLLAB_INTERNAL_URL ?? "ws://127.0.0.1:4100";
const SECRET = process.env.SERVICE_SECRET;
if (!SECRET) throw new Error("SERVICE_SECRET missing (run with --env-file=../../.env)");

const results = [];
const check = (name, ok, detail = "") => {
  results.push(Boolean(ok));
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail && !ok ? `  — ${String(typeof detail === "string" ? detail : JSON.stringify(detail)).replace(/\s+/g, " ").slice(0, 500)}` : ""}`);
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const cookies = new Map();
async function call(path, json) {
  const response = await fetch(`${BASE}${path}`, {
    method: json === undefined ? "GET" : "POST",
    signal: AbortSignal.timeout(90_000),
    headers: { origin: BASE, ...(json !== undefined && { "content-type": "application/json" }), cookie: [...cookies].map(([name, value]) => `${name}=${value}`).join("; ") },
    body: json === undefined ? undefined : JSON.stringify(json),
  });
  for (const line of response.headers.getSetCookie()) {
    const pair = line.split(";", 1)[0];
    const at = pair.indexOf("=");
    if (at > 0) cookies.set(pair.slice(0, at), pair.slice(at + 1));
  }
  const text = await response.text();
  try {
    return { status: response.status, body: JSON.parse(text) };
  } catch {
    return { status: response.status, body: text };
  }
}
const signedIn = await call("/api/auth/sign-in/email", { email: "test1@codechatter.local", password: "codechatter123" });
if (signedIn.status !== 200) throw new Error(`sign-in: ${signedIn.status}`);
const automations = (body) => call(`/api/rooms/${ROOM}/automations`, body);

const doc = new Y.Doc();
const collab = new HocuspocusProviderWebsocket({ url: COLLAB, WebSocketPolyfill: WebSocket, maxAttempts: 3 });
const provider = new HocuspocusProvider({ websocketProvider: collab, name: filesDocName(ROOM), document: doc, token: () => signServiceToken(SECRET, { aud: "collab", sub: filesDocName(ROOM) }) });
provider.attach();
await new Promise((resolve, reject) => {
  provider.on("synced", resolve);
  setTimeout(() => reject(new Error("collab sync timed out")), 15000);
});

const stamp = Date.now().toString(36);
const FOLDER = `tables-${stamp}`;
const TABLE = `Deploys ${stamp}`;

async function finished(id, seconds = 120) {
  for (let i = 0; i < seconds * 2; i++) {
    const details = await automations({ op: "run-details", id });
    if (details.status === 200 && details.body.finishedAt) return details.body;
    await sleep(500);
  }
  return null;
}
const tables = (body) => automations({ op: "tables", ...body });
let tableId = null;

try {
  let manifest = await automations({ op: "manifest" });
  for (let i = 0; i < 60 && manifest.status !== 200; i++) {
    await sleep(2000);
    manifest = await automations({ op: "manifest" });
  }
  const webhook = manifest.body.pieces["@activepieces/piece-webhook"];
  const handling = { continueOnFailure: { value: false }, retryOnFailure: { value: false } };
  const table = (name, input, next = null) => ({ name, type: "CODE", displayName: name, valid: true, skip: false, builtin: "data_table", settings: { sourceCode: { code: "// built in\n", packageJson: "{}" }, input: { table: TABLE, test: "equals", ...input }, errorHandlingOptions: handling }, nextAction: next });
  const write = (key, first) => {
    const path = `${FOLDER}/${key}.flow.json`;
    const trigger = { name: "trigger", type: "PIECE_TRIGGER", displayName: "When", valid: true, settings: { pieceName: "@activepieces/piece-webhook", pieceVersion: webhook.version, triggerName: "catch_webhook", input: { authType: "none", authFields: {} }, propertySettings: {} }, nextAction: first };
    createFileAtPath(doc, path, JSON.stringify({ id: `flow_${key}_${stamp}`, displayName: `${key} ${stamp}`, schemaVersion: "27", trigger }, null, 2));
    return path;
  };

  // ---- A table, made from the tool ----
  const made = await tables({ action: "create", name: TABLE, columns: [{ name: "service", type: "text" }, { name: "ok", type: "boolean" }, { name: "count", type: "number" }, { name: "at", type: "date" }] });
  tableId = made.body?.table?.id ?? null;
  check("a data table is made, with its typed columns", made.status === 200 && /^table_/.test(tableId ?? "") && made.body.table.columns.length === 4, made.body);
  const twice = await tables({ action: "create", name: TABLE.toUpperCase() });
  check("and its name is its own, whatever its case", twice.status !== 200 && /already/.test(JSON.stringify(twice.body)), twice.body);
  const listed = await tables({ action: "list" });
  check("it's listed", (listed.body?.tables ?? []).some((each) => each.id === tableId && each.rows === 0), listed.body);

  // ---- The built-in step, on the engine: add, get, change, add or change, remove ----
  const ALL = write(
    "all",
    table("add", { operation: "insert", rows: "{{trigger.output.body.rows}}" },
      table("get", { operation: "get", column: "ok", test: "is_true", value: "" },
        table("change", { operation: "update", column: "service", value: "api", values: { count: 5 } },
          table("both", { operation: "upsert", key: "service", rows: [{ service: "api", count: 7 }, { service: "web", ok: true, count: 1 }] },
            table("gone", { operation: "delete", column: "service", value: "db" }, table("after", { operation: "get", limit: 10 })))))),
  );
  const BAD = write("bad", table("add", { operation: "insert", rows: [{ service: "x", count: "lots" }] }));
  const NONE = write("none", { ...table("add", { operation: "get" }), settings: { ...table("add", {}).settings, input: { table: `Nothing ${stamp}`, operation: "get" } } });
  const WHOLE = write("whole", table("wipe", { operation: "delete" }));
  await sleep(2000);

  const started = await automations({ op: "run", path: ALL, payload: { rows: [{ service: "api", ok: "yes", count: "2", at: "2026-12-01T10:00:00+05:30", extra: "left out" }, { service: "db", ok: false, count: 3 }] } });
  const run = await finished(started.body?.id);
  const out = (step) => run?.steps?.[step]?.output;
  check("a run of every operation succeeds", run?.status === "SUCCEEDED", run?.failedStep ?? run?.status);
  check("Add rows: typed as their columns, other fields left out", out("add")?.length === 2 && out("add")[0].ok === true && out("add")[0].count === 2 && out("add")[0].at === "2026-12-01T04:30:00.000Z" && !("extra" in out("add")[0]), out("add"));
  check("Get rows: those passing the test", out("get")?.length === 1 && out("get")[0].service === "api", out("get"));
  check("Change rows: only the columns given", out("change")?.length === 1 && out("change")[0].count === 5 && out("change")[0].ok === true, out("change"));
  check("Add or change rows: matched on a column", JSON.stringify(out("both")?.map((row) => [row.service, row.count, row.action])) === JSON.stringify([["api", 7, "changed"], ["web", 1, "added"]]), out("both"));
  check("Remove rows: those passing the test", out("gone")?.length === 1 && out("gone")[0].service === "db", out("gone"));
  check("and what's left", JSON.stringify(out("after")?.map((row) => row.service)) === JSON.stringify(["api", "web"]), out("after"));

  const bad = await finished((await automations({ op: "run", path: BAD, payload: {} })).body?.id);
  check("a value that isn't its column's fails the step, saying so", bad?.status === "FAILED" && /count takes a number/.test(JSON.stringify(bad?.failedStep ?? bad?.message)), bad?.failedStep ?? bad?.message);
  const none = await finished((await automations({ op: "run", path: NONE, payload: {} })).body?.id);
  check("a table that isn't there says so", none?.status === "FAILED" && /no data table called Nothing/.test(JSON.stringify(none?.failedStep ?? none?.message)), none?.failedStep ?? none?.message);
  const whole = await finished((await automations({ op: "run", path: WHOLE, payload: {} })).body?.id);
  check("removing rows without saying which isn't done", whole?.status === "FAILED" && /Say which rows to remove/.test(JSON.stringify(whole?.failedStep ?? whole?.message)), whole?.failedStep ?? whole?.message);

  // ---- The tool: rows read, a cell changed, a row removed, columns, the name ----
  const rows = await tables({ action: "rows", table: tableId });
  check("the tool reads the rows the flow left", rows.status === 200 && rows.body.total === 2 && rows.body.rows.length === 2, rows.body);
  const web = rows.body.rows.find((row) => row.service === "web");
  const changed = await tables({ action: "change-row", table: tableId, rowId: web?.id, values: { count: 42 } });
  check("a cell changed from the tool", changed.status === 200 && changed.body.rows?.[0]?.count === 42, changed.body);
  const wrong = await tables({ action: "change-row", table: tableId, rowId: web?.id, values: { ok: "perhaps" } });
  check("and a wrong one refused", wrong.status !== 200 && /true or false/.test(JSON.stringify(wrong.body)), wrong.body);
  const added = await tables({ action: "add-column", table: tableId, column: { name: "region", type: "text" } });
  const takenOff = await tables({ action: "remove-column", table: tableId, column: "at" });
  check("columns added and taken off", added.body?.table?.columns?.length === 5 && takenOff.body?.table?.columns?.map((column) => column.name).join() === "service,ok,count,region", takenOff.body);
  const removed = await tables({ action: "remove-rows", table: tableId, rowIds: [web?.id] });
  check("a row removed", removed.body?.rows?.length === 1 && (await tables({ action: "rows", table: tableId })).body.total === 1, removed.body);
  const renamed = await tables({ action: "rename", table: tableId, name: `${TABLE} renamed` });
  check("the table renamed", renamed.body?.table?.name === `${TABLE} renamed`, renamed.body);
  const odd = await tables({ action: "create", name: "../escape" });
  check("a name that isn't one is refused", odd.status !== 200, odd.body);
} catch (error) {
  check("no crash", false, error.stack ?? error.message);
} finally {
  if (tableId) {
    const gone = await tables({ action: "remove", table: tableId });
    check("the table is removed", gone.status === 200 && !((await tables({ action: "list" })).body?.tables ?? []).some((each) => each.id === tableId), gone.body);
  }
  const folder = findByPath(doc, FOLDER);
  if (folder) trash(doc, folder.id);
  for (let i = 0; i < 60 && (provider.hasUnsyncedChanges || !provider.isSynced); i++) await sleep(250);
  await sleep(500);
  check("what it made is gone", !provider.hasUnsyncedChanges && !findByPath(doc, FOLDER));
  provider.destroy();
  collab.destroy();
}

const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} passed`);
process.exit(passed === results.length ? 0 : 1);
