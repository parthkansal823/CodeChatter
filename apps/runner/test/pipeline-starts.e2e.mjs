// Pipelines that start by themselves, the whole way, in E2ETST: turned on through the API, then started by its schedule (with two API servers wanting each time: one of
// its own on :4038, from the dev watcher's dist, runs its timer every second), by files changing, by a commit in the sandbox and by a chat message, each step reading
// what started it. Also: whoever turned one on is told when it starts failing, once; the file changed by hand is followed; and one with nothing left to start it turns
// itself off. About a minute and a half, as cron counts in whole minutes. It turns off and removes what it made, and the git repository it made.
//   node --env-file=../../.env test/pipeline-starts.e2e.mjs        (from apps/runner, with the dev stack running; the room's sandbox must have pipeline.py)
import { spawn } from "node:child_process";
import { createRequire } from "node:module";

import { signServiceToken } from "@codechatter/auth/service-token";
import { createFileAtPath, filesDocName, findByPath, setFileText, trash } from "@codechatter/workspace-model";
import { HocuspocusProvider, HocuspocusProviderWebsocket } from "@hocuspocus/provider";
import WebSocket from "ws";
import * as Y from "yjs";

const BASE = process.env.APP_URL ?? "http://localhost:8080";
const RUNNER = process.env.RUNNER_URL ?? "http://127.0.0.1:4200";
const ROOM = "E2ETST";
const COLLAB = process.env.COLLAB_INTERNAL_URL ?? "ws://127.0.0.1:4100";
const SECRET = process.env.SERVICE_SECRET;
if (!SECRET) throw new Error("SERVICE_SECRET missing (run with --env-file=../../.env)");

const results = [];
const check = (name, ok, detail = "") => {
  results.push(Boolean(ok));
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail && !ok ? `  — ${String(typeof detail === "string" ? detail : JSON.stringify(detail)).replace(/\s+/g, " ").slice(0, 700)}` : ""}`);
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (what, condition, ms = 30_000) => {
  let last;
  for (const by = Date.now() + ms; Date.now() < by; await sleep(250)) {
    last = await what();
    if (condition(last)) return last;
  }
  return last;
};

const cookies = new Map();
async function call(path, { method = "GET", json } = {}) {
  const response = await fetch(`${BASE}${path}`, {
    method,
    signal: AbortSignal.timeout(120_000),
    headers: { origin: BASE, ...(json !== undefined && { "content-type": "application/json" }), ...(cookies.size && { cookie: [...cookies].map(([name, value]) => `${name}=${value}`).join("; ") }) },
    body: json !== undefined ? JSON.stringify(json) : undefined,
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
const signedIn = await call("/api/auth/sign-in/email", { method: "POST", json: { email: "test1@codechatter.local", password: "codechatter123" } });
if (signedIn.status !== 200) throw new Error(`sign-in: ${signedIn.status}`);
const ask = (json) => call(`/api/rooms/${ROOM}/pipelines`, { method: "POST", json });
const runOf = async (id) => (await ask({ op: "run", id })).body;
const isOver = (run) => run.finishedAt !== null && run.finishedAt !== undefined;
const logOf = async (id, step, from) => (await ask({ op: "log", id, step, ...(from !== undefined && { from }) })).body;

const doc = new Y.Doc();
const socket = new HocuspocusProviderWebsocket({ url: COLLAB, WebSocketPolyfill: WebSocket, maxAttempts: 3 });
const provider = new HocuspocusProvider({ websocketProvider: socket, name: filesDocName(ROOM), document: doc, token: () => signServiceToken(SECRET, { aud: "collab", sub: filesDocName(ROOM) }) });
provider.attach();
await new Promise((resolve, reject) => {
  provider.on("synced", resolve);
  setTimeout(() => reject(new Error("collab sync timed out")), 15000);
});

const stamp = Date.now().toString(36);
const FOLDER = `pipelines-test-${stamp}`;
const made = new Set();
/** A file of the room, written or changed. */
function write(path, text) {
  const node = findByPath(doc, path);
  if (node) setFileText(doc, node.id, text);
  else createFileAtPath(doc, path, text);
  made.add(path);
}
const pipeline = (name) => `pipelines/${name}-${stamp}.yaml`;
/** Waits until the sandbox reads the pipeline as the editor has it, and gives what it read. */
async function listed(path, right = (one) => !one.problem) {
  const found = await until(async () => (await ask({ op: "list" })).body.pipelines?.find((one) => one.path === path), (one) => one && right(one), 60_000);
  return found;
}
const start = async (path) => {
  const started = await ask({ op: "start", path });
  if (started.status !== 200) throw new Error(`start ${path}: ${started.status} ${JSON.stringify(started.body)}`);
  return started.body.id;
};

// The second server: the dev API's build, with its timer every second.
const second = spawn(process.execPath, ["--enable-source-maps", "--env-file-if-exists=../../.env", "dist/main.js"], {
  cwd: new URL("../../api/", import.meta.url),
  env: { ...process.env, API_PORT: "4038", LOG_LEVEL: "warn", AUTOMATION_SCHEDULE_TICK_MS: "1000" },
  stdio: ["ignore", "ignore", "pipe"],
});
let secondErrors = "";
second.stderr.on("data", (chunk) => (secondErrors += chunk));

// The browser's Socket.IO client, from the web app's packages.
const { io } = createRequire(new URL("../../web/package.json", import.meta.url))("socket.io-client");
const room = io(BASE, { path: "/socket.io", transports: ["websocket"], extraHeaders: { origin: BASE, cookie: [...cookies].map(([name, value]) => `${name}=${value}`).join("; ") } });
await new Promise((resolve, reject) => {
  room.once("connect", resolve);
  room.once("connect_error", reject);
});
await room.emitWithAck("room:join", ROOM);
/** A person's own connection to the files, as their browser makes it: what the sandbox's side of the sync writes (the one above) starts nothing. */
const mine = new Y.Doc();
const myCookies = [...cookies].map(([name, value]) => `${name}=${value}`).join("; ");
const mySocket = new HocuspocusProviderWebsocket({
  url: `${BASE.replace(/^http/, "ws")}/collab`,
  WebSocketPolyfill: class extends WebSocket {
    constructor(url, protocols) {
      super(url, protocols, { headers: { cookie: myCookies, origin: BASE } });
    }
  },
  maxAttempts: 3,
});
const myProvider = new HocuspocusProvider({ websocketProvider: mySocket, name: filesDocName(ROOM), document: mine, token: "session" });
myProvider.attach();
await new Promise((resolve, reject) => {
  myProvider.on("synced", resolve);
  setTimeout(() => reject(new Error("a person's connection timed out")), 15000);
});
const writeAsMe = (path, text) => {
  createFileAtPath(mine, path, text);
  made.add(path);
};
const say = (text) => room.timeout(15_000).emitWithAck("chat:send", { roomId: ROOM, clientId: crypto.randomUUID(), body: text });
/** A script run by the runner itself (no person, so no room event). */
async function shell(name, text) {
  write(`${FOLDER}/${name}`, text);
  await sleep(1500);
  const answer = await fetch(`${RUNNER}/rooms/${ROOM}/runs`, { method: "POST", headers: { authorization: `Bearer ${signServiceToken(SECRET, { aud: "runner", sub: ROOM, uid: "e2e-user", name: "E2E" })}`, "content-type": "application/json" }, body: JSON.stringify({ path: `${FOLDER}/${name}`, stateVector: Buffer.from(Y.encodeStateVector(doc)).toString("base64") }), signal: AbortSignal.timeout(60_000) });
  return answer.text();
}
const startsUrl = `/api/rooms/${ROOM}/pipelines/starts`;
const kept = async (path) => (await call(startsUrl)).body.find?.((one) => one.path === path);
const turnOn = async (path) => call(startsUrl, { method: "POST", json: { enabled: true, path, on: (await listed(path, (one) => one.on)).on } });
const turnOff = (path) => call(startsUrl, { method: "POST", json: { enabled: false, path } });
const runsOf = async (path, trigger) => ((await ask({ op: "runs", path })).body.runs ?? []).filter((run) => run.trigger === trigger);
/** The runs something started, once there are this many and they're over. */
const started = (path, trigger, count = 1, ms = 30_000) => until(() => runsOf(path, trigger), (runs) => runs.length >= count && runs.every(isOver), ms);
const told = async (name) => ((await call("/api/me/notifications")).body.items ?? []).filter((item) => item.type === "pipeline.failed" && item.payload.pipeline === name);

const SHOW = 'cat "$PIPELINE_EVENT"';
let madeGit = false;
try {
  const timed = pipeline("timed");
  write(timed, `name: Timed ${stamp}\non:\n  schedule: "* * * * *"\nstages:\n  - { name: Show, run: '${SHOW}' }\n`);
  const onFiles = pipeline("files");
  write(onFiles, `on:\n  files: [ "${FOLDER}/watched/**" ]\nstages:\n  - { name: Show, run: '${SHOW}' }\n`);
  const onCommit = pipeline("commit");
  write(onCommit, `on: { commit: true }\nstages:\n  - { name: Show, run: '${SHOW}' }\n`);
  const onChat = pipeline("chat");
  write(onChat, `name: Chatty ${stamp}\non: { chat: /check-${stamp} }\nstages:\n  - { name: Show, run: '${SHOW}; grep -q break "$PIPELINE_EVENT" && exit 9 || true' }\n`);

  // --- Turning on ---
  await listed(timed);
  check("Nothing starts by itself until someone turns it on", (await kept(timed)) === undefined);
  const wrong = await call(startsUrl, { method: "POST", json: { enabled: true, path: timed, on: { schedule: "61 * * * *", timezone: "UTC", commit: false, push: false, files: null, chat: null } } });
  check("A schedule that can't be isn't taken, and says why", wrong.status === 400 && /schedule/.test(JSON.stringify(wrong.body)), wrong);
  const none = await call(startsUrl, { method: "POST", json: { enabled: true, path: timed, on: { schedule: null, timezone: "UTC", commit: false, push: false, files: null, chat: null } } });
  check("Nor is one with nothing to start it", none.status === 400, none);
  const on = await turnOn(timed);
  check("Turned on, it says when it runs next", on.status === 200 && on.body.enabled && on.body.nextRunAt > Date.now() && on.body.nextRunAt - Date.now() <= 61_000 && on.body.by === signedIn.body.user.id, on);
  for (const path of [onFiles, onCommit, onChat]) await turnOn(path);
  check("Everyone in the room sees which are on", (await call(startsUrl)).body.filter((one) => one.path.includes(stamp)).length === 4);

  // --- Files ---
  writeAsMe(`${FOLDER}/other.txt`, "not watched\n");
  writeAsMe(`${FOLDER}/watched/a.txt`, "watched\n");
  const [byFiles] = await started(onFiles, "files");
  const files = byFiles && JSON.parse((await logOf(byFiles.id, "0-0")).text);
  check("Files changing start it, told which, and only those it listens for", byFiles?.state === "succeeded" && files.files.length === 1 && files.files[0].path === `${FOLDER}/watched/a.txt`, files ?? "no run");

  // --- The chat ---
  await say(`/check-${stamp} all the things`);
  await say(`not a command: /check-${stamp}`);
  const [byChat] = await started(onChat, "chat");
  const message = byChat && JSON.parse((await logOf(byChat.id, "0-0")).text);
  check("A chat message starts it, with what follows the command", byChat?.state === "succeeded" && message.args === "all the things" && message.by?.[0]?.name === signedIn.body.user.name, message ?? "no run");
  check("A message with it further on doesn't", (await runsOf(onChat, "chat")).length === 1);

  // --- Commits ---
  const git = 'git -c user.name="Asha Test" -c user.email=asha@example.com';
  const committed = await shell("commit.sh", `cd /workspace\nif [ -e .git ]; then echo "HAD GIT"; exit 0; fi\ngit init -q -b cc-pipelines-test\necho MADE GIT\nsleep 6\n${git} commit -q --allow-empty -m "First of the test"\necho COMMITTED\n`);
  madeGit = committed.includes("MADE GIT");
  const [byCommit] = await started(onCommit, "commit", 1, 60_000);
  const commit = byCommit && JSON.parse((await logOf(byCommit.id, "0-0")).text);
  check("A commit in the sandbox starts it, told which", committed.includes("COMMITTED") && byCommit?.state === "succeeded" && commit.branch === "cc-pipelines-test" && commit.commits?.[0]?.message === "First of the test", commit ?? committed.slice(-300));

  // --- Failing ---
  const name = `Chatty ${stamp}`;
  await say(`/check-${stamp} break`);
  const failed = await started(onChat, "chat", 2);
  const once = await until(() => told(name), (items) => items.length > 0, 15_000);
  check("Whoever turned it on is told when it fails, and why", failed[0].state === "failed" && once.length === 1 && /Show/.test(once[0].payload.excerpt), once);
  await say(`/check-${stamp} break again`);
  await started(onChat, "chat", 3);
  await sleep(6000);
  check("Failing again tells them nothing new", (await told(name)).length === 1);
  await say(`/check-${stamp} fine`);
  await started(onChat, "chat", 4);
  await sleep(6000);
  await say(`/check-${stamp} break`);
  await started(onChat, "chat", 5);
  check("Failing after it has worked does", (await until(() => told(name), (items) => items.length > 1, 15_000)).length === 2);

  // --- The schedule ---
  const onTime = await started(timed, "schedule", 1, 75_000);
  const slot = onTime[0] && JSON.parse((await logOf(onTime[0].id, "0-0")).text);
  check("Its time comes, and it runs, told which time", onTime[0]?.state === "succeeded" && /:00\.000Z$/.test(slot.scheduledAt), slot ?? "no run");
  const slots = [];
  for (const run of onTime) slots.push(JSON.parse((await logOf(run.id, "0-0")).text).scheduledAt);
  check("Once for each time, with two servers wanting it", new Set(slots).size === slots.length, slots);

  // --- The file, changed by hand ---
  write(onChat, `name: Chatty ${stamp}\non: { chat: /check-${stamp}, files: "${FOLDER}/none/**" }\nstages:\n  - { name: Fine, run: echo fine }\n`);
  await listed(onChat, (one) => one.on?.files);
  await say(`/check-${stamp}`);
  await started(onChat, "chat", 6);
  check("What starts it follows its file from the next run", (await until(() => kept(onChat), (one) => one.on.files !== null, 10_000)).on.files === `${FOLDER}/none/**`);
  write(onChat, `name: Chatty ${stamp}\nstages:\n  - { name: Fine, run: echo fine }\n`);
  await listed(onChat, (one) => one.on === null);
  await say(`/check-${stamp}`);
  const off = await until(() => kept(onChat), (one) => !one.enabled, 15_000);
  check("With nothing left in the file to start it, it turns itself off and says so", off.enabled === false && /doesn't say what starts it/.test(off.problem ?? ""), off);
  trash(doc, findByPath(doc, onFiles).id);
  await sleep(2000);
  writeAsMe(`${FOLDER}/watched/b.txt`, "watched\n");
  const gone = await until(() => kept(onFiles), (one) => !one.enabled, 20_000);
  check("So does one whose file is gone", gone.enabled === false && /isn't in the room/.test(gone.problem ?? ""), gone);

  // --- Turning off ---
  const before = (await runsOf(onCommit, "commit")).length;
  check("Turned off, it's forgotten", (await turnOff(onCommit)).status === 200 && (await kept(onCommit)) === undefined && (await turnOff(onCommit)).status === 409);
  await shell("again.sh", `cd /workspace\n${git} commit -q --allow-empty -m "Second of the test"\n`);
  await sleep(6000);
  check("And nothing starts it", (await runsOf(onCommit, "commit")).length === before);
  check("The second server had no errors", !/error/i.test(secondErrors), secondErrors.slice(-500));
} catch (error) {
  check("Nothing threw", false, `${error.stack} ${secondErrors.slice(-400)}`);
} finally {
  for (const one of (await call(startsUrl)).body) if (one.path.includes(stamp)) await turnOff(one.path);
  if (madeGit) await shell("uncommit.sh", "rm -rf /workspace/.git\n");
  second.kill();
  room.close();
  myProvider.destroy();
  mySocket.destroy();
  for (const path of made) {
    const node = findByPath(doc, path);
    if (node) trash(doc, node.id);
  }
  const folder = findByPath(doc, FOLDER);
  if (folder) trash(doc, folder.id);
  await sleep(1500);
  provider.destroy();
  socket.destroy();
}
const failures = results.filter((ok) => !ok).length;
console.log(`\n${results.length - failures}/${results.length} passed`);
process.exit(failures ? 1 : 0);
