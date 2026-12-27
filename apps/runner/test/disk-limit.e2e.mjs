// How much disk a room may fill (src/disk-limit.ts), in real sandboxes: runners of its own (ports 4207 and 4208, namespaces "diskroom" and "diskserver", so the
// dev runner's sandboxes are untouched), with a limit of 0.1 GB for each of a room's two volumes. A program fills the room: the sandbox stops, everyone's
// told why, nothing starts but a terminal, where files can be deleted and not written, whatever is tried; then it starts as usual. And the server's own
// disk: with less left than is kept free, nothing starts, and the room that's writing stops. The two parts run side by side, each on runners of its own.
//   node --env-file=../../.env test/disk-limit.e2e.mjs        (from apps/runner, with the dev stack running; or one part: … disk-limit.e2e.mjs room, or server)
import { spawn } from "node:child_process";
import { mkdtemp, open, rm, statfs } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { signServiceToken } from "@codechatter/auth/service-token";
import { createFileAtPath, filesDocName, findByPath, trash } from "@codechatter/workspace-model";
import { HocuspocusProvider, HocuspocusProviderWebsocket } from "@hocuspocus/provider";
import WebSocket from "ws";
import * as Y from "yjs";

const PART = process.argv[2];
if (!PART) {
  const parts = ["room", "server"].map((part) => {
    const child = spawn(process.execPath, [...process.execArgv, process.argv[1], part], { stdio: ["ignore", "pipe", "inherit"] });
    let said = "";
    child.stdout.on("data", (chunk) => (said += chunk));
    return new Promise((resolve) => child.once("close", (code) => resolve({ said, code })));
  });
  const both = await Promise.all(parts);
  for (const { said } of both) process.stdout.write(said);
  process.exit(both.every(({ code }) => code === 0) ? 0 : 1);
}

const ROOM = process.env.E2E_ROOM ?? "E2ETST"; // seeded for tests; never a room people use
const PORT = PART === "room" ? 4207 : 4208;
const RUNNER = `http://127.0.0.1:${PORT}`;
const COLLAB = process.env.COLLAB_INTERNAL_URL ?? "ws://127.0.0.1:4100";
const SECRET = process.env.SERVICE_SECRET;
if (!SECRET) throw new Error("SERVICE_SECRET missing (run with --env-file=../../.env)");

const results = [];
const check = (name, ok, detail = "") => {
  results.push(Boolean(ok));
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && detail !== "" ? `  — ${String(detail).replace(/\s+/g, " ").slice(-400)}` : ""}`);
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const token = () => `Bearer ${signServiceToken(SECRET, { aud: "runner", sub: ROOM, uid: "e2e-user", name: "E2E" })}`;
const call = async (method, path, body) => {
  const res = await fetch(`${RUNNER}/rooms/${ROOM}${path && `/${path}`}`, {
    method,
    headers: { authorization: token(), "content-type": "application/json" },
    ...(method !== "GET" && { body: JSON.stringify(body ?? {}) }),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const status = async () => (await call("GET", "sandbox")).body;
const health = async () => (await fetch(`${RUNNER}/healthz`)).json();
/** Asks until it's so, or the time's up; the last answer either way. */
async function until(ask, is, seconds) {
  let answer;
  for (let i = 0; i < seconds * 2; i++) {
    answer = await ask().catch(() => null);
    if (answer && is(answer)) return answer;
    await sleep(500);
  }
  return answer;
}

// The room's live files.
const doc = new Y.Doc();
const docName = filesDocName(ROOM);
const socket = new HocuspocusProviderWebsocket({ url: COLLAB, WebSocketPolyfill: WebSocket, maxAttempts: 3 });
const provider = new HocuspocusProvider({ websocketProvider: socket, name: docName, document: doc, token: () => signServiceToken(SECRET, { aud: "collab", sub: docName }) });
provider.attach();
await new Promise((resolve, reject) => {
  provider.on("synced", resolve);
  setTimeout(() => reject(new Error("collab sync timed out")), 15_000);
});
const dir = `disk-${PART}-${Date.now().toString(36)}`;
const put = (name, content) => createFileAtPath(doc, `${dir}/${name}`, content, null);

/** Run a file, to its end. */
async function run(name) {
  const res = await fetch(`${RUNNER}/rooms/${ROOM}/runs`, {
    method: "POST",
    headers: { authorization: token(), "content-type": "application/json" },
    body: JSON.stringify({ path: `${dir}/${name}`, stateVector: Buffer.from(Y.encodeStateVector(doc)).toString("base64") }),
    signal: AbortSignal.timeout(120_000),
  });
  const events = (await res.text()).split("\n").filter((line) => line.startsWith("{")).map((line) => JSON.parse(line));
  return {
    output: events.filter((e) => e.type === "output").map((e) => e.data).join(""),
    exit: events.find((e) => e.type === "exit")?.exit,
    error: events.find((e) => e.type === "error")?.message,
  };
}

/** A terminal: what's on it, and what it was told. */
async function terminal(session) {
  const ws = new WebSocket(`${RUNNER.replace("http", "ws")}/rooms/${ROOM}/terminal?session=${session}&cols=160&rows=50`, { headers: { authorization: token() } });
  const term = { screen: "", ready: false, closed: null, close: () => ws.close() };
  ws.on("message", (data, binary) => {
    if (binary) return void (term.screen += data.toString().replace(/\x1b(\[[0-9;?]*[A-Za-z]|\][^\x07]*\x07|[()][A-B0-2])/g, ""));
    const said = JSON.parse(data.toString());
    if (said.state === "ready") term.ready = true;
    if (said.state === "closed") term.closed = said.message ?? "";
  });
  ws.on("error", () => {});
  /** Types a line and waits for what its output should have in it (never what was typed: the line itself is echoed). */
  term.type = async (line, wait, seconds = 15) => {
    term.screen = "";
    ws.send(JSON.stringify({ t: "in", d: `${line}\r` }));
    await until(async () => ({ screen: term.screen }), ({ screen }) => wait.test(screen) || term.closed !== null, seconds);
    return wait.test(term.screen);
  };
  await until(async () => term, () => term.ready || term.closed !== null, 60);
  return term;
}

let runner = null;
let log = "";
async function start(more = {}) {
  log = "";
  runner = spawn(process.execPath, ["--import", "tsx", "--env-file-if-exists=../../.env", "src/main.ts"], {
    env: { ...process.env, RUNNER_PORT: String(PORT), RUNNER_DRIVER: "docker", SANDBOX_NAMESPACE: `disk${PART}`, SANDBOX_STORAGE_GB: "0.1", ...more },
    stdio: ["ignore", "pipe", "pipe"],
  });
  runner.stdout.on("data", (chunk) => (log += chunk));
  runner.stderr.on("data", (chunk) => (log += chunk));
  for (let i = 0; i < 60 && !(await fetch(`${RUNNER}/healthz`).then((r) => r.ok, () => false)); i++) await sleep(500);
}
async function stop() {
  if (!runner) return;
  const gone = new Promise((resolve) => runner.once("exit", resolve));
  if (process.platform === "win32") spawn("taskkill", ["/pid", String(runner.pid), "/t", "/f"]);
  else runner.kill("SIGKILL"); // as a crash would: its containers stay up
  await gone;
  runner = null;
}

const host = await mkdtemp(join(tmpdir(), "cc-disk-"));
/** Written, not just asked for: a file with a hole in it takes nothing. */
async function takeFromHost(mb) {
  const file = await open(join(host, "filler"), "w");
  const chunk = Buffer.alloc(16 * 1024 * 1024, 1);
  for (let i = 0; i < mb / 16; i++) await file.write(chunk);
  await file.close();
}

const LIMIT = 0.1 * 2 * 1024;
const FILL = `import os, time
with open(os.path.expanduser("~/big"), "wb") as f:
    for _ in range(300):
        f.write(b"x" * 1024 * 1024)
print("written", flush=True)
time.sleep(100)
`;

/** One room, filled past its limit, cleaned up, and used again. */
async function room() {
  put("hello.py", 'print("hello " + str(6 * 7))\n');
  put("fill.py", FILL);

  await start();
  check("health says nobody looks at the server's disk without SANDBOX_DISK_PATH", (await health()).disk === null);
  const hello = await run("hello.py");
  check("a room under its limit runs as usual", hello.exit?.code === 0 && hello.output.includes("hello 42"), JSON.stringify(hello));
  const counted = await until(status, (s) => s.disk?.usedMb !== null, 30);
  check("what it takes is counted, and shown with its limit", counted.disk.usedMb >= 0 && counted.disk.usedMb < LIMIT && Math.round(counted.disk.limitMb) === Math.round(LIMIT) && counted.disk.full === null, JSON.stringify(counted.disk));

  const watching = await terminal("watching");
  check("a terminal opens as usual", watching.ready && (await watching.type("echo open$((40+2)) > ~/note; cat ~/note", /open42/)), watching.screen);
  const filled = await run("fill.py");
  check("the program that filled it is ended, and its Run says why", filled.output.includes("written") && filled.exit?.reason === "error" && /a room may take/.test(filled.exit.message ?? ""), JSON.stringify(filled.exit ?? filled.error));
  await until(async () => watching, () => watching.closed !== null, 10);
  check("the terminals that were open are told the same", /a room may take/.test(watching.closed ?? ""), watching.closed);
  const full = await status();
  check("the room says it's full, and its sandbox is off", full.running === false && full.disk.usedMb > LIMIT && /delete what isn't needed/.test(full.disk.full ?? ""), JSON.stringify(full));

  const refused = await run("hello.py");
  check("Run starts nothing, and says why", /a room may take/.test(refused.error ?? "") && !refused.exit, JSON.stringify(refused));
  const database = await call("POST", "databases/redis");
  check("nor does a database", database.status >= 400 && /a room may take/.test(database.body?.error ?? ""), JSON.stringify(database));
  check("nor did any of that start the sandbox", (await status()).running === false);

  // A terminal to clean up in.
  const cleaning = await terminal("cleaning");
  check("a terminal opens, and says what it's for", cleaning.ready && (await until(async () => cleaning, () => /Files can be deleted here/.test(cleaning.screen), 10)) && /Files can be deleted here/.test(cleaning.screen), cleaning.screen || cleaning.closed);
  check("what's biggest can be looked for", await cleaning.type("du -xhd1 /workspace ~ 2>/dev/null | sort -rh | head -3", /30\dM\s*\/home\/ccuser/), cleaning.screen);
  check("a write is refused, and the shell goes on", (await cleaning.type("echo more > ~/more; echo after$((40+2))", /after42/)) && /too large/i.test(cleaning.screen), cleaning.screen);
  check("by any program", await cleaning.type(`python3 -c 'open("/home/ccuser/more2", "w").write("x")' 2>&1 | tail -1`, /File too large|Errno 27/), cleaning.screen);
  check("what's there can't be made bigger either", (await cleaning.type("cat ~/big >> ~/note; wc -c < ~/note; echo size$((40+2))", /size42/)) && /\b7\b/.test(cleaning.screen), cleaning.screen);
  check("and the limit can't be lifted from inside", (await cleaning.type("ulimit -f unlimited; ulimit -f; echo asked$((40+2))", /asked42/)) && /not permitted/i.test(cleaning.screen), cleaning.screen);
  const second = await terminal("cleaning2");
  check("a second terminal is no way round", second.ready && (await second.type("echo more > ~/more3; echo after$((40+2))", /after42/)) && /too large/i.test(second.screen), second.screen);
  check("Run still starts nothing while it's open", /a room may take/.test((await run("hello.py")).error ?? ""));

  await cleaning.type("rm ~/big; echo gone$((40+2))", /gone42/);
  await until(async () => cleaning, () => cleaning.closed !== null, 45);
  check("once there's room, the terminal that could only delete closes", cleaning.closed === "", String(cleaning.closed));
  const cleaned = await status();
  check("and the room isn't full any more", cleaned.disk.full === null && cleaned.disk.usedMb < LIMIT, JSON.stringify(cleaned.disk));
  const again = await run("hello.py");
  check("Run works again", again.exit?.code === 0 && again.output.includes("hello 42"), JSON.stringify(again));
  const after = await terminal("after");
  check("so does writing, with what wasn't deleted still there", after.ready && (await after.type("cat ~/note; echo written > ~/more && cat ~/more", /open42[\s\S]*written\s/)) && !/Files can be deleted here/.test(after.screen), after.screen);
  after.close();

}

/** The server's own disk, stood in for by this machine's: what's kept free is a little under what's free now. */
async function server() {
  put("hello.py", 'print("hello " + str(6 * 7))\n');
  // As much again and again in one file: a lot of writing, and never much on the disk.
  put("churn.py", `import os
while True:
    with open(os.path.expanduser("~/churn"), "wb") as f:
        for _ in range(60):
            f.write(os.urandom(1024 * 1024))
        f.flush(); os.fsync(f.fileno())
`);
  const { bavail, bsize } = await statfs(host);
  const freeGb = (bavail * bsize) / 1024 ** 3;
  await start({ SANDBOX_DISK_PATH: host, SANDBOX_DISK_RESERVE_GB: String((freeGb - 1.5).toFixed(3)), SANDBOX_STORAGE_GB: "5" });
  const roomy = await until(health, (h) => h.disk?.freeMb !== null, 10);
  check("with SANDBOX_DISK_PATH the runner knows what's left", roomy.disk.low === false && Math.abs(roomy.disk.freeMb / 1024 - freeGb) < 1, JSON.stringify(roomy.disk));
  const churning = run("churn.py");
  await until(status, (s) => s.running, 60);
  await sleep(4_000);
  await takeFromHost(1_920);
  const low = await until(health, (h) => h.disk?.low, 10);
  check("less than is kept free: the server's disk is low", low.disk.low === true, JSON.stringify(low.disk));
  const churned = await churning;
  check("the room that was writing is stopped, and told why", churned.exit?.reason === "error" && /server's disk is nearly full/.test(churned.exit.message ?? ""), JSON.stringify(churned.exit ?? churned.error));
  check("nothing starts in it", /server's disk is nearly full/.test((await run("hello.py")).error ?? ""));
  const metrics = await fetch(`${RUNNER}/metrics`, { headers: { authorization: `Bearer ${process.env.METRICS_TOKEN ?? ""}` } }).then((r) => r.text());
  check("the metrics have what's left and what's kept free", /codechatter_runner_disk_free_bytes\{[^}]*\} \d/.test(metrics) && /codechatter_runner_disk_reserve_bytes\{[^}]*\} \d/.test(metrics), metrics.slice(0, 200));
  const helping = await terminal("helping");
  check("a terminal opens there to delete, not write", helping.ready && (await helping.type("rm ~/churn; echo more > ~/more4; echo after$((40+2))", /after42/)) && /too large/i.test(helping.screen), helping.screen || helping.closed);

  await rm(join(host, "filler"), { force: true });
  await until(health, (h) => h.disk && !h.disk.low, 15);
  await until(status, (s) => s.disk?.full === null, 15);
  const back = await run("hello.py");
  check("with room on the server again, so does the room", back.exit?.code === 0 && back.output.includes("hello 42"), JSON.stringify(back));

  // A room that was off, on a server that's low.
  await stop();
  await start({ SANDBOX_DISK_PATH: host, SANDBOX_DISK_RESERVE_GB: String((freeGb + 500).toFixed(0)) });
  await until(health, (h) => h.disk?.low, 10);
  await call("DELETE", ""); // Its sandbox was up, which nobody stops for being there.
  const off = await run("hello.py");
  check("on a server that's low, a room that's off doesn't start", /server's disk is nearly full, so nothing can start/.test(off.error ?? ""), JSON.stringify(off));
}

try {
  await (PART === "room" ? room() : server());
} catch (error) {
  check("the suite ran to its end", false, error.stack ?? error);
} finally {
  await call("DELETE", "").catch(() => {});
  await stop();
  await rm(host, { recursive: true, force: true }).catch(() => {});
  const folder = findByPath(doc, dir);
  if (folder) trash(doc, folder.id);
  await sleep(1_500);
  provider.destroy();
  socket.destroy();
  if (results.includes(false)) console.log(log.split("\n").slice(-15).join("\n"));
}
console.log(`\n${PART}: ${results.filter(Boolean).length}/${results.length} passed\n`);
process.exit(results.every(Boolean) ? 0 : 1);
