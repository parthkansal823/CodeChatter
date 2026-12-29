// What someone who may only look at a room can't reach through its preview: the sandbox's own doors, which are for the room's code. A preview reaches any port
// a program in the sandbox listens on, so while a flow runs there's its worker, which holds the room's connections, and while someone debugs there's a
// debugger, which runs whatever it's told. A dev server on a port like any other still opens. In a room of its own, removed at the end.
//   node --env-file=../../.env test/preview-doors.e2e.mjs        (from apps/runner, with the dev stack running and the current sandbox images)
import { signServiceToken } from "@codechatter/auth/service-token";
import { createFileAtPath, filesDocName } from "@codechatter/workspace-model";
import { HocuspocusProvider, HocuspocusProviderWebsocket } from "@hocuspocus/provider";
import { request } from "node:http";
import WebSocket from "ws";
import * as Y from "yjs";

const BASE = process.env.APP_URL ?? "http://localhost:8080";
const API = `http://127.0.0.1:${process.env.API_PORT ?? 4000}`;
const COLLAB = process.env.COLLAB_INTERNAL_URL ?? "ws://127.0.0.1:4100";
const SECRET = process.env.SERVICE_SECRET;
if (!SECRET) throw new Error("SERVICE_SECRET missing (run with --env-file=../../.env)");

const results = [];
const check = (name, ok, detail = "") => {
  results.push(Boolean(ok));
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail && !ok ? `  — ${String(typeof detail === "string" ? detail : JSON.stringify(detail)).replace(/\s+/g, " ").slice(0, 400)}` : ""}`);
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** A person signed in, with their own cookies. */
async function person(email) {
  const response = await fetch(`${BASE}/api/auth/sign-in/email`, { method: "POST", headers: { origin: BASE, "content-type": "application/json" }, body: JSON.stringify({ email, password: "codechatter123" }) });
  if (!response.ok) throw new Error(`sign-in ${email}: ${response.status}`);
  const cookie = response.headers.getSetCookie().map((one) => one.split(";")[0]).join("; ");
  const call = async (path, method = "GET", json) => {
    const answer = await fetch(`${BASE}${path}`, { method, signal: AbortSignal.timeout(120_000), headers: { origin: BASE, cookie, ...(json !== undefined && { "content-type": "application/json" }) }, ...(json !== undefined && { body: JSON.stringify(json) }) });
    const text = await answer.text();
    return { status: answer.status, body: text.startsWith("{") || text.startsWith("[") ? JSON.parse(text) : text };
  };
  return Object.assign(call, { cookie });
}

/** Someone's way into one port of the room's preview: requests and WebSockets, as a browser there would make them. */
async function preview(who, room, port) {
  const link = await who(`/api/rooms/${room}/preview`, "POST", { port });
  if (link.status !== 200) return { get: async () => ({ status: link.status, text: JSON.stringify(link.body) }), socket: async () => link.status };
  const ticket = new URL(link.body.url);
  const ask = (path, cookie) =>
    new Promise((resolve, reject) => {
      const { hostname, port: door } = new URL(API);
      const asked = request({ hostname, port: door, path, agent: false, headers: { host: ticket.host, ...(cookie && { cookie }) } }, (answer) => {
        let text = "";
        answer.on("data", (chunk) => (text += chunk)).on("end", () => resolve({ status: answer.statusCode, text, headers: answer.headers }));
      });
      asked.setTimeout(30_000, () => asked.destroy(new Error("no answer")));
      asked.on("error", reject).end();
    });
  const entered = await ask(`${ticket.pathname}${ticket.search}`);
  const cookie = (entered.headers["set-cookie"] ?? []).map((one) => one.split(";")[0]).join("; ");
  return {
    get: (path) => ask(path, cookie),
    /** The open WebSocket, or the refusal's status. */
    socket: (path) =>
      new Promise((resolve) => {
        const ws = new WebSocket(`${API.replace(/^http/, "ws")}${path}`, { headers: { host: ticket.host, cookie } });
        ws.on("open", () => resolve(ws));
        ws.on("unexpected-response", (_request, answer) => resolve(answer.statusCode));
        ws.on("error", () => resolve("closed"));
      }),
  };
}

const [owner, viewer] = await Promise.all([person("test1@codechatter.local"), person("test2@codechatter.local")]);
const two = (await viewer("/api/me")).body.user.id;
const NAME = "door-test";
const HIDDEN = `made-up-secret-${Date.now().toString(36)}`;
let room = null;
let collab = null;
let provider = null;
let terminal = null;
let debugging = null;

try {
  const created = await owner("/api/rooms", "POST", { name: `Preview doors ${Date.now().toString(36)}`, templateId: "blank" });
  room = created.body.id;
  await viewer("/api/rooms/join", "POST", { code: room, inviteToken: created.body.inviteToken });
  await owner(`/api/rooms/${room}/people/${two}`, "PATCH", { role: "viewer" });
  check("theyMayOnlyLook", (await viewer(`/api/rooms/${room}`)).body.role === "viewer");

  const doc = new Y.Doc();
  collab = new HocuspocusProviderWebsocket({ url: COLLAB, WebSocketPolyfill: WebSocket, maxAttempts: 3 });
  provider = new HocuspocusProvider({ websocketProvider: collab, name: filesDocName(room), document: doc, token: () => signServiceToken(SECRET, { aud: "collab", sub: filesDocName(room) }) });
  provider.attach();
  await new Promise((resolve, reject) => {
    provider.on("synced", resolve);
    setTimeout(() => reject(new Error("collab sync timed out")), 15_000);
  });

  // ---- While a flow runs: its worker ----
  let manifest = await owner(`/api/rooms/${room}/automations`, "POST", { op: "manifest" });
  for (let i = 0; i < 60 && manifest.status !== 200; i++) {
    await sleep(2000);
    manifest = await owner(`/api/rooms/${room}/automations`, "POST", { op: "manifest" });
  }
  const webhook = manifest.body.pieces["@activepieces/piece-webhook"];
  const saved = await owner(`/api/rooms/${room}/automations/connections`, "PUT", { name: NAME, piece: "@activepieces/piece-postgres", value: { type: "CUSTOM_AUTH", props: { host: "postgres", port: 5432, user: "room", password: HIDDEN, database: "app", enable_ssl: false, reject_unauthorized: false } } });
  check("theRoomHasAConnection", saved.status === 200, saved.body);
  createFileAtPath(doc, "server.py", 'from http.server import BaseHTTPRequestHandler, HTTPServer\nclass Page(BaseHTTPRequestHandler):\n    def do_GET(self):\n        self.send_response(200)\n        self.end_headers()\n        self.wfile.write(b"the dev server")\nHTTPServer(("127.0.0.1", 3000), Page).serve_forever()\n');
  createFileAtPath(doc, "app.js", 'require("node:http").createServer((_req, res) => res.end("being debugged")).listen(3100, "127.0.0.1");\n');
  createFileAtPath(
    doc,
    "wait.flow.json",
    JSON.stringify({
      id: "flow_doors",
      displayName: "Takes its time",
      schemaVersion: "27",
      trigger: {
        name: "trigger",
        type: "PIECE_TRIGGER",
        displayName: "When called",
        valid: true,
        settings: { pieceName: "@activepieces/piece-webhook", pieceVersion: webhook.version, triggerName: "catch_webhook", input: { authType: "none", authFields: {} }, propertySettings: {} },
        nextAction: { name: "hold", type: "CODE", displayName: "Hold", valid: true, skip: false, settings: { sourceCode: { code: "export const code = async (inputs) => { await new Promise((done) => setTimeout(done, 25000)); return typeof inputs.auth; };", packageJson: "{}" }, input: { auth: `{{connections['${NAME}']}}` }, errorHandlingOptions: { continueOnFailure: { value: false }, retryOnFailure: { value: false } } }, nextAction: null },
      },
    }),
  );
  await sleep(2500);
  const ports = async () => (await viewer(`/api/rooms/${room}/sandbox`)).body.ports ?? [];
  const before = await ports();
  const run = await owner(`/api/rooms/${room}/automations`, "POST", { op: "run", path: "wait.flow.json", payload: {} });
  check("aFlowRuns", Boolean(run.body?.id), run.body);
  let worker = [];
  for (let i = 0; i < 20 && worker.length === 0; i++) {
    await sleep(750);
    worker = (await ports()).filter((port) => !before.includes(port));
  }
  check("itsWorkerListens", worker.length > 0, "no port seen");
  const answers = [];
  for (const port of worker) {
    const door = await preview(viewer, room, port);
    for (const path of [`/v1/worker/app-connections/${NAME}`, "/v1/worker/project"]) answers.push({ port, path, ...(await door.get(path)) });
  }
  check("theConnectionsSecretStaysIn", !answers.some((answer) => answer.text.includes(HIDDEN)), answers.map(({ port, path, status, text }) => ({ port, path, status, secret: text.includes(HIDDEN) })));
  check("nothingElseOfItsAnswers", answers.every((answer) => answer.status >= 400), answers.map(({ path, status }) => ({ path, status })));
  let ended = null;
  for (let i = 0; i < 120 && !ended?.body?.finishedAt; i++) {
    await sleep(500);
    ended = await owner(`/api/rooms/${room}/automations`, "POST", { op: "run-details", id: run.body.id });
  }
  check("theFlowStillGetsIt", ended?.body?.status === "SUCCEEDED" && ended.body.steps?.hold?.output === "object", ended?.body?.steps?.hold ?? ended?.body);

  // ---- While something is debugged: its debugger ----
  terminal = new WebSocket(`${API.replace(/^http/, "ws")}/ws/terminal?room=${room}&n=1&cols=100&rows=30`, { headers: { origin: BASE, cookie: owner.cookie } });
  await new Promise((resolve, reject) => {
    terminal.on("message", (data, binary) => !binary && data.toString().includes('"ready"') && resolve());
    terminal.on("error", reject);
    setTimeout(() => reject(new Error("the terminal didn't open")), 60_000);
  });
  terminal.send(JSON.stringify({ t: "in", d: "node --inspect=127.0.0.1:9229 -e 'setInterval(() => {}, 1000)' >/dev/null 2>&1 & python3 server.py >/dev/null 2>&1 &\r" }));
  for (let i = 0; i < 40 && !((await ports()).includes(9229) && (await ports()).includes(3000)); i++) await sleep(500);
  check("aDebuggerAndADevServerListen", (await ports()).includes(9229) && (await ports()).includes(3000), await ports());

  /** What they manage to run in the program being debugged, through a preview. */
  const takeOver = async (who) => {
    const door = await preview(who, room, 9229);
    const listed = await door.get("/json/list");
    const path = listed.text.startsWith("[") ? new URL(JSON.parse(listed.text)[0].webSocketDebuggerUrl).pathname : null;
    if (!path) return { listed: listed.status };
    const socket = await door.socket(path);
    if (typeof socket !== "object") return { listed: listed.status, socket };
    const answer = await new Promise((resolve) => {
      socket.on("message", (data) => resolve(JSON.parse(data.toString()).result?.result?.value));
      socket.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression: "'ran ' + process.pid" } }));
      setTimeout(() => resolve("no answer"), 5_000);
    });
    socket.terminate();
    return { ran: answer };
  };
  const theirs = await takeOver(viewer);
  check("someoneWhoMayOnlyLookRunsNothingInIt", !String(theirs.ran ?? "").startsWith("ran "), theirs);
  const mine = await takeOver(owner);
  check("whoeverMayRunCodeStillReachesIt", String(mine.ran ?? "").startsWith("ran "), mine);

  // ---- And a dev server is there for everyone ----
  const page = await (await preview(viewer, room, 3000)).get("/");
  check("aViewerStillSeesTheDevServer", page.status === 200 && page.text === "the dev server", page);

  // ---- The room's own debugger: its port starts programs for whoever asks, and the program's own page is still a page ----
  const quiet = await ports();
  debugging = new WebSocket(`${API.replace(/^http/, "ws")}/ws/debug?room=${room}`, { headers: { origin: BASE, cookie: owner.cookie } });
  const said = [];
  debugging.on("message", (data) => said.push(data.toString()));
  await new Promise((resolve, reject) => debugging.on("open", resolve).on("error", reject));
  debugging.send(JSON.stringify({ type: "cc", command: "start", arguments: { path: "app.js" } }));
  let opened = [];
  for (let i = 0; i < 60 && !(opened.includes(3100) && opened.length > 1); i++) {
    await sleep(1000);
    opened = (await ports()).filter((port) => !quiet.includes(port));
  }
  check("theDebuggerAndItsProgramListen", opened.includes(3100) && opened.length > 1, { opened, said: said.slice(-3) });
  const seen = await Promise.all(opened.map(async (port) => ({ port, ...(await (await preview(viewer, room, port)).get("/")) })));
  check("aViewerSeesTheProgramBeingDebugged", seen.some(({ port, status, text }) => port === 3100 && status === 200 && text === "being debugged"), seen.map(({ port, status }) => ({ port, status })));
  check("andNoneOfTheDebuggersPorts", seen.every(({ port, status }) => port === 3100 || status === 403), seen.map(({ port, status }) => ({ port, status })));
} catch (error) {
  check("noUnexpectedError", false, error.stack ?? String(error));
} finally {
  terminal?.terminate();
  debugging?.terminate();
  provider?.destroy();
  collab?.destroy();
  if (room) await owner(`/api/rooms/${room}`, "DELETE").catch(() => {});
}
console.log(`${results.filter(Boolean).length}/${results.length} passed`);
process.exit(results.every(Boolean) ? 0 : 1);
