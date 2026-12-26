// n8n's AI chains as built-in steps, the whole way, in E2ETST's sandbox by Activepieces' real engine and whatever AI .env has (the local Ollama, normally):
// one run reading a support email with Information Extractor (a name, an amount as a number, a date), Text Classifier (only the categories given),
// Sentiment Analysis (with strength and confidence) and Summarize. With no AI set up, the first step's plain refusal is what's checked. Real models
// differ, so the checks are of shape and sense rather than exact words. It removes what it made. A few minutes on a laptop's CPU.
//   node --env-file=../../.env test/automation-ai-steps.e2e.mjs        (from apps/runner, with the dev stack running)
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
const FOLDER = `ai-steps-${stamp}`;

async function finished(id, seconds = 600) {
  for (let i = 0; i < seconds * 2; i++) {
    const details = await automations({ op: "run-details", id });
    if (details.status === 200 && details.body.finishedAt) return details.body;
    await sleep(500);
  }
  return null;
}

const EMAIL = `Hi team, this is Asha Rao from Brightline. Our invoice INV-2207 for 18,500 rupees was charged twice this month, and the dashboard has been
down since Tuesday, so nobody here can work. We have a board review on 2026-12-03 and need this fixed before then. Honestly we're very frustrated.`;

try {
  let manifest = await automations({ op: "manifest" });
  for (let i = 0; i < 60 && manifest.status !== 200; i++) {
    await sleep(2000);
    manifest = await automations({ op: "manifest" });
  }
  const webhook = manifest.body.pieces["@activepieces/piece-webhook"];
  const handling = { continueOnFailure: { value: false }, retryOnFailure: { value: false } };
  const builtin = (name, kind, input, next = null) => ({ name, type: "CODE", displayName: name, valid: true, skip: false, builtin: kind, settings: { sourceCode: { code: "// built in\n", packageJson: "{}" }, input, errorHandlingOptions: handling }, nextAction: next });
  const path = `${FOLDER}/support.flow.json`;
  const trigger = { name: "trigger", type: "PIECE_TRIGGER", displayName: "An email", valid: true, settings: { pieceName: "@activepieces/piece-webhook", pieceVersion: webhook.version, triggerName: "catch_webhook", input: { authType: "none", authFields: {} }, propertySettings: {} } };
  trigger.nextAction = builtin(
    "fields",
    "ai_extract",
    { text: "{{trigger.output.body.email}}", attributes: [{ name: "customer", type: "string", description: "the person writing", required: true }, { name: "amount", type: "number", description: "the amount of money mentioned" }, { name: "deadline", type: "date", description: "the date they need it by" }, { name: "invoice", type: "string", description: "the invoice number" }] },
    builtin(
      "kind",
      "ai_classify",
      { text: "{{trigger.output.body.email}}", categories: "billing: about money, invoices or charges\noutage: something is down\nfeature: asking for something new", multiple: true, fallback: "other" },
      builtin("mood", "ai_sentiment", { text: "{{trigger.output.body.email}}", detailed: true }, builtin("brief", "ai_summarize", { text: "{{trigger.output.body.email}}", length: "short" })),
    ),
  );
  createFileAtPath(doc, path, JSON.stringify({ id: `flow_ai_${stamp}`, displayName: `AI steps ${stamp}`, schemaVersion: "27", settings: { timeoutSeconds: 900 }, trigger }, null, 2));
  await sleep(2000);

  const started = await automations({ op: "run", path, payload: { email: EMAIL } });
  const run = await finished(started.body?.id);
  const out = (step) => run?.steps?.[step]?.output;
  const refusal = JSON.stringify(run?.failedStep ?? run?.message ?? "");
  if (run?.status === "FAILED" && /AI|model|set up|isn't on|not available|provider/i.test(refusal) && !out("fields")) {
    // No AI on this server: the steps say so plainly, which is all that can be checked here.
    check("with no AI set up, the first AI step says so plainly", true, refusal);
  } else {
    check("a run of the four AI steps succeeds, on the room's own AI", run?.status === "SUCCEEDED", run?.failedStep ?? run?.status);
    const fields = out("fields")?.output ?? {};
    check("Information Extractor: the customer as text and the amount as a number", /asha/i.test(String(fields.customer)) && fields.amount === 18500, fields);
    check("and a date as a date", fields.deadline === null || /^\d{4}-\d{2}-\d{2}/.test(String(fields.deadline)), fields.deadline);
    const kind = out("kind");
    check("Text Classifier: only the categories given, several here", Array.isArray(kind?.categories) && kind.categories.length >= 1 && kind.categories.every((each) => ["billing", "outage", "feature", "other"].includes(each)) && kind.categories.some((each) => each === "billing" || each === "outage"), kind);
    const mood = out("mood");
    check("Sentiment: one of the three, with how strongly and how sure", ["Positive", "Neutral", "Negative"].includes(mood?.sentiment) && mood.strength >= 0 && mood.strength <= 1 && mood.confidence >= 0 && mood.confidence <= 1, mood);
    check("and a frustrated email isn't positive", mood?.sentiment !== "Positive", mood?.sentiment);
    const brief = out("brief");
    check("Summarize: a short summary, shorter than the email", typeof brief?.summary === "string" && brief.summary.length > 10 && brief.summary.length < EMAIL.length && brief.parts === 1, brief);
    console.log(`  (model: ${out("fields")?.model ?? "?"}; categories: ${kind?.categories?.join(", ")}; sentiment: ${mood?.sentiment}; summary: ${String(brief?.summary).slice(0, 160)})`);
  }
} catch (error) {
  check("no crash", false, error.stack ?? error.message);
} finally {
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
