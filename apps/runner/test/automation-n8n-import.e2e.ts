// Workflows imported from n8n (apps/web/components/room/tools/automations/import-n8n.ts), run on Activepieces' real engine in E2ETST's sandbox: the
// workflows are written as n8n exports them, converted as the tool converts them, and each converted step checked against what its piece or built-in
// step really has. Then two are run: data steps, n8n's expressions in code steps, its Code node, IF, Switch, Loop Over Items and a Merge after branches.
// It removes what it made.
//   pnpm exec tsx --env-file=../../.env test/automation-n8n-import.e2e.ts        (from apps/runner, with the dev stack running)
import { signServiceToken } from "@codechatter/auth/service-token";
import { createFileAtPath, filesDocName, findByPath, trash } from "@codechatter/workspace-model";
import { HocuspocusProvider, HocuspocusProviderWebsocket } from "@hocuspocus/provider";
import WebSocket from "ws";
import * as Y from "yjs";

import { BUILTINS } from "../../web/components/room/tools/automations/builtins.ts";
import { importN8n, type N8nImport } from "../../web/components/room/tools/automations/import-n8n.ts";
import { allSteps, type FlowStep } from "../../web/components/room/tools/automations/model.ts";

const ROOM = process.env.E2E_ROOM ?? "E2ETST";
const RUNNER = process.env.RUNNER_URL ?? "http://127.0.0.1:4200";
const COLLAB = process.env.COLLAB_INTERNAL_URL ?? "ws://127.0.0.1:4100";
const SECRET = process.env.SERVICE_SECRET!;
if (!SECRET) throw new Error("SERVICE_SECRET missing (run with --env-file=../../.env)");

const results: boolean[] = [];
const check = (name: string, ok: unknown, detail: unknown = "") => {
  results.push(Boolean(ok));
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail && !ok ? `  — ${String(typeof detail === "string" ? detail : JSON.stringify(detail)).replace(/\s+/g, " ").slice(0, 700)}` : ""}`);
};
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const token = () => `Bearer ${signServiceToken(SECRET, { aud: "runner", sub: ROOM, uid: "e2e-user", name: "E2E" })}`;
const ask = async (body: unknown) => {
  const response = await fetch(`${RUNNER}/rooms/${ROOM}/automations`, { method: "POST", headers: { authorization: token(), "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(120_000) });
  return { status: response.status, body: (await response.json()) as any };
};

type Node = { id: string; name: string; type: string; typeVersion: number; position: [number, number]; parameters: Record<string, unknown>; disabled?: boolean };
let at = 0;
const node = (name: string, type: string, typeVersion: number, parameters: Record<string, unknown> = {}): Node => ({ id: `id-${++at}`, name, type: type.includes(".") ? type : `n8n-nodes-base.${type}`, typeVersion, position: [at * 220, 300], parameters });
const to = (...names: string[]) => names.map((name) => ({ node: name, type: "main", index: 0 }));
const toInput = (name: string, index: number) => [{ node: name, type: "main", index }];
const condition = (left: string, type: string, operation: string, right: unknown) => ({ id: `c-${++at}`, leftValue: left, rightValue: right, operator: { type, operation } });
const conditions = (...all: unknown[]) => ({ options: { caseSensitive: true, leftValue: "", typeValidation: "strict" }, conditions: all, combinator: "and" });

// Orders: data steps, an Edit Fields worked out, the Code node, IF, and a Merge after its branches.
const ORDERS = {
  name: "Orders from n8n",
  nodes: [
    node("Webhook", "webhook", 2, { httpMethod: "POST", path: "orders", options: {} }),
    node("Split", "splitOut", 1, { fieldToSplitOut: "body.orders", options: {} }),
    node("Big ones", "filter", 2, { conditions: conditions(condition("={{ $json.total }}", "number", "gt", 10)), options: {} }),
    node("Sort", "sort", 1, { sortFieldsUi: { sortField: [{ fieldName: "total", order: "descending" }] }, options: {} }),
    node("Shape", "set", 3.4, { mode: "manual", assignments: { assignments: [{ id: "a1", name: "label", value: "={{ $json.id }}: {{ $json.total * 2 }}", type: "string" }] }, options: {} }),
    node("Count", "code", 2, { jsCode: "return [{ json: { count: $input.all().length, first: $input.first().json.label, tag: $('Webhook').first().json.body.tag } }];" }),
    node("Many?", "if", 2, { conditions: conditions(condition("={{ $json.count }}", "number", "gt", 1)), options: {} }),
    node("Yes", "set", 3.4, { mode: "manual", includeOtherFields: true, assignments: { assignments: [{ id: "a2", name: "verdict", value: "many", type: "string" }] }, options: {} }),
    node("No", "set", 3.4, { mode: "manual", includeOtherFields: true, assignments: { assignments: [{ id: "a3", name: "verdict", value: "few", type: "string" }] }, options: {} }),
    node("Together", "merge", 3, {}),
  ],
  connections: {
    Webhook: { main: [to("Split")] },
    Split: { main: [to("Big ones")] },
    "Big ones": { main: [to("Sort")] },
    Sort: { main: [to("Shape")] },
    Shape: { main: [to("Count")] },
    Count: { main: [to("Many?")] },
    "Many?": { main: [to("Yes"), to("No")] },
    Yes: { main: [toInput("Together", 0)] },
    No: { main: [toInput("Together", 1)] },
  },
  settings: { executionOrder: "v1" },
  tags: [{ name: "Orders" }],
};

// Triage: an IF worked out by a code step, Switch with a fallback, Loop Over Items with the Code node for each item, and Stop and Error.
const TRIAGE = {
  name: "Triage from n8n",
  nodes: [
    node("Webhook", "webhook", 2, { httpMethod: "POST", path: "triage", options: {} }),
    node("Has a title?", "if", 2, { conditions: conditions(condition("={{ ($json.body.title ?? '').trim().length }}", "number", "gt", 0)), options: {} }),
    node("Kind", "switch", 3, {
      rules: { values: ["bug", "idea"].map((kind) => ({ conditions: conditions(condition("={{ $json.body.kind }}", "string", "equals", kind)), renameOutput: true, outputKey: kind })) },
      options: { fallbackOutput: "extra" },
    }),
    node("Bug note", "set", 3.4, { mode: "manual", assignments: { assignments: [{ id: "b1", name: "title", value: "={{ $json.body.title.toUpperCase() }}", type: "string" }] }, options: {} }),
    node("Ideas", "splitOut", 1, { fieldToSplitOut: "body.items", options: {} }),
    node("Each", "splitInBatches", 3, { options: {} }),
    node("Double", "code", 2, { mode: "runOnceForEachItem", jsCode: "$json.n = $json.n * 2;\nreturn $json;" }),
    node("Unknown", "stopAndError", 1, { errorMessage: "=Unknown kind: {{ $json.body.kind }}" }),
    node("No title", "stopAndError", 1, { errorMessage: "A title is needed" }),
  ],
  connections: {
    Webhook: { main: [to("Has a title?")] },
    "Has a title?": { main: [to("Kind"), to("No title")] },
    Kind: { main: [to("Bug note"), to("Ideas"), to("Unknown")] },
    Ideas: { main: [to("Each")] },
    Each: { main: [[], to("Double")] },
    Double: { main: [to("Each")] },
  },
};

// Not run here (they need the internet, a schedule or the AI): converted, and each step checked against what its piece has.
const SERVICES = {
  name: "Digest from n8n",
  nodes: [
    node("Every morning", "scheduleTrigger", 1.2, { rule: { interval: [{ field: "days", triggerAtHour: 9 }] } }),
    node("Fetch", "httpRequest", 4.2, { method: "POST", url: "https://example.com/api", sendHeaders: true, headerParameters: { parameters: [{ name: "accept", value: "application/json" }] }, sendBody: true, specifyBody: "json", jsonBody: '={ "day": "{{ $json.timestamp }}" }', options: {} }),
    node("Pause", "wait", 1.1, { amount: 2, unit: "minutes" }),
    node("Classify", "@n8n/n8n-nodes-langchain.textClassifier", 1, { inputText: "={{ $json.text }}", categories: { categories: [{ category: "bug" }, { category: "idea" }] } }),
    node("Model", "@n8n/n8n-nodes-langchain.lmChatOllama", 1, {}),
    node("Answer", "respondToWebhook", 1.1, { respondWith: "json", responseBody: '={ "ok": true }' }),
    node("Post", "slack", 2.2, { select: "channel", text: "hi" }),
  ],
  connections: { "Every morning": { main: [to("Fetch")] }, Fetch: { main: [to("Pause")] }, Pause: { main: [to("Classify")] }, Classify: { main: [to("Answer"), to("Post")] }, Model: { ai_languageModel: [[{ node: "Classify", type: "ai_languageModel", index: 0 }]] } },
};

const manifest = await ask({ op: "manifest" });
const pieces = manifest.body.pieces as Record<string, any>;
check("thePiecesAreAvailable", manifest.status === 200 && Object.keys(pieces).length >= 40);
const convert = (workflow: unknown): N8nImport => {
  const result = importN8n(JSON.stringify(workflow), { pieces });
  if ("error" in result) throw new Error(result.error);
  return result;
};
const orders = convert(ORDERS);
const triage = convert(TRIAGE);
const services = convert(SERVICES);

/** Each step is one the engine has: a piece's action or trigger with only fields it has, a built-in step we run, a code step with code. */
function problemsOf(result: N8nImport): string[] {
  const problems: string[] = [];
  for (const step of allSteps(result.flow.trigger) as FlowStep[]) {
    const settings = step.settings as Record<string, any>;
    if (step.type === "PIECE" || step.type === "PIECE_TRIGGER") {
      const piece = pieces[settings.pieceName];
      const part = step.type === "PIECE" ? piece?.actions?.[settings.actionName] : piece?.triggers?.[settings.triggerName];
      if (!part) problems.push(`${step.name}: ${settings.pieceName} has no ${settings.actionName ?? settings.triggerName}`);
      else for (const key of Object.keys(settings.input ?? {})) if (!(key in (part.fields ?? {})) && key !== "auth") problems.push(`${step.name}: ${key} isn't a field of ${settings.actionName ?? settings.triggerName}`);
    } else if (step.builtin) {
      if (!BUILTINS[step.builtin]) problems.push(`${step.name}: no built-in ${step.builtin}`);
    } else if (step.type === "CODE" && !String(settings.sourceCode?.code ?? "").includes("export const code")) problems.push(`${step.name}: no code`);
  }
  return problems;
}
check("ordersConvertsWholly", orders.converted === orders.nodes && problemsOf(orders).length === 0, { converted: orders.converted, of: orders.nodes, problems: problemsOf(orders) });
check("triageConvertsWholly", triage.converted === triage.nodes && problemsOf(triage).length === 0, { converted: triage.converted, of: triage.nodes, problems: problemsOf(triage) });
check("theServicesWorkflowsStepsAreRealOnes", problemsOf(services).length === 0, problemsOf(services));
check("andWhatsNotHereIsSaid", services.notes.some((note) => note.node === "Post" && note.kind === "left out") && services.notes.some((note) => note.node === "Classify" && /Model/.test(note.text)), services.notes);
check("theScheduleIsTheScheduleTrigger", (services.flow.trigger.settings as any).triggerName === "every_day" && (services.flow.trigger.settings as any).input.hour_of_the_day === 9);

const doc = new Y.Doc();
const socket = new HocuspocusProviderWebsocket({ url: COLLAB, WebSocketPolyfill: WebSocket as never, maxAttempts: 3 });
const provider = new HocuspocusProvider({ websocketProvider: socket, name: filesDocName(ROOM), document: doc, token: () => signServiceToken(SECRET, { aud: "collab", sub: filesDocName(ROOM) }) });
provider.attach();
await new Promise((resolve, reject) => {
  provider.on("synced", resolve);
  setTimeout(() => reject(new Error("collab sync timed out")), 15000);
});
const FOLDER = `auto-n8n-${Date.now().toString(36)}`;
const vector = () => Buffer.from(Y.encodeStateVector(doc)).toString("base64");
const runOnce = async (path: string, payload: unknown): Promise<any> => {
  const run = await ask({ op: "run", path, payload, stateVector: vector() });
  if (run.status !== 200) return { status: "NOT STARTED", message: JSON.stringify(run.body).slice(0, 300), steps: {} };
  for (let i = 0; i < 240; i++) {
    const found = await ask({ op: "run-details", id: run.body.id });
    if (found.status === 200) return found.body;
    await sleep(250);
  }
  return { status: "NEVER FINISHED", steps: {} };
};
const stepOf = (result: N8nImport, display: string) => (allSteps(result.flow.trigger) as FlowStep[]).find((step) => step.displayName === display)?.name ?? display;
const outputOf = (details: any, result: N8nImport, display: string) => details.steps?.[stepOf(result, display)]?.output;

try {
  const ordersPath = `${FOLDER}/orders.flow.json`;
  const triagePath = `${FOLDER}/triage.flow.json`;
  createFileAtPath(doc, ordersPath, JSON.stringify(orders.flow, null, 2));
  createFileAtPath(doc, triagePath, JSON.stringify(triage.flow, null, 2));

  const many = await runOnce(ordersPath, { tag: "q3", orders: [{ id: "a", total: 5 }, { id: "b", total: 20 }, { id: "c", total: 15 }] });
  check("ordersRuns", many.status === "SUCCEEDED", many);
  check("splitFilterAndSortAsN8n", JSON.stringify(outputOf(many, orders, "Sort")?.map((item: any) => item.id)) === '["b","c"]', outputOf(many, orders, "Sort"));
  check("editFieldsWorkedOutByN8nsExpressions", JSON.stringify(outputOf(many, orders, "Shape")) === JSON.stringify([{ label: "b: 40" }, { label: "c: 30" }]), outputOf(many, orders, "Shape"));
  check("theCodeNodeWithInputAndAnotherNode", JSON.stringify(outputOf(many, orders, "Count")) === JSON.stringify([{ count: 2, first: "b: 40", tag: "q3" }]), outputOf(many, orders, "Count"));
  check("ifChoseTrue", outputOf(many, orders, "Yes")?.[0]?.verdict === "many" && outputOf(many, orders, "No") === undefined, many.steps);
  check("andTheMergeAfterItHasTheBranchThatRan", JSON.stringify(outputOf(many, orders, "Together")?.map((item: any) => item.verdict)) === '["many"]', outputOf(many, orders, "Together"));

  const few = await runOnce(ordersPath, { tag: "q4", orders: [{ id: "d", total: 50 }] });
  check("theOtherWayIfChoseFalse", few.status === "SUCCEEDED" && outputOf(few, orders, "No")?.[0]?.verdict === "few" && outputOf(few, orders, "Yes") === undefined, few);
  check("andTheMergeHasIt", JSON.stringify(outputOf(few, orders, "Together")?.map((item: any) => item.verdict)) === '["few"]', outputOf(few, orders, "Together"));

  const bug = await runOnce(triagePath, { title: "crash on save", kind: "bug" });
  check("anIfWorkedOutByCode", bug.status === "SUCCEEDED" && JSON.stringify(outputOf(bug, triage, "Has a title?: the test")) === '{"matches":[true]}', bug);
  check("switchsFirstRule", JSON.stringify(outputOf(bug, triage, "Bug note")) === JSON.stringify([{ title: "CRASH ON SAVE" }]), outputOf(bug, triage, "Bug note"));

  const idea = await runOnce(triagePath, { title: "more", kind: "idea", items: [{ n: 1 }, { n: 5 }] });
  // Inside a loop, each time round is in the loop step's iterations.
  const rounds = (idea.steps?.[stepOf(triage, "Each")]?.output?.iterations ?? []) as Array<Record<string, any>>;
  const doubled = rounds.map((round) => round[stepOf(triage, "Double")]?.output);
  check("loopOverItemsWithTheCodeNodeForEach", idea.status === "SUCCEEDED" && JSON.stringify(doubled) === JSON.stringify([[{ n: 2 }], [{ n: 10 }]]), { status: idea.status, message: idea.message, doubled });

  const other = await runOnce(triagePath, { title: "hm", kind: "question" });
  check("theFallbackStopsWithN8nsMessage", other.status === "FAILED" && /Unknown kind: question/.test(JSON.stringify(other)), other);

  const untitled = await runOnce(triagePath, { title: "  ", kind: "bug" });
  check("andTheIfsOtherWay", untitled.status === "FAILED" && /A title is needed/.test(JSON.stringify(untitled)), untitled);
} catch (error) {
  check("noCrash", false, (error as Error).stack ?? String(error));
} finally {
  const folder = findByPath(doc, FOLDER);
  if (folder) trash(doc, folder.id);
  for (let i = 0; i < 40 && provider.hasUnsyncedChanges; i++) await sleep(250);
  check("whatItMadeIsGone", !provider.hasUnsyncedChanges && !findByPath(doc, FOLDER));
  provider.destroy();
  socket.destroy();
}

const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} passed`);
process.exit(passed === results.length ? 0 : 1);
