// When the sandbox's service goes away in the middle of a run, the room is told the run is over, and why: before, the page showed it running for
// ever. A program that's only quiet isn't taken for one that's gone. An API of its own on :4049, with a stand-in for the runner behind it.
//   node --env-file=../../.env test/run-lost.e2e.mjs        (from apps/api, with the dev stack running: it uses the watcher's dist)
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const { io } = createRequire(new URL("../../web/package.json", import.meta.url))("socket.io-client");
const ORIGIN = process.env.APP_URL ?? "http://localhost:8080";
const PORT = 4049;
const API = `http://127.0.0.1:${PORT}`;
const ROOM = "E2ETST";
const results = [];
const check = (name, ok, detail = "") => {
  results.push(Boolean(ok));
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  — ${JSON.stringify(detail)?.slice(0, 300)}`}`);
};

/** A runner that starts what it's asked to, and then does as the file's name says. */
const runner = createServer(async (req, res) => {
  let text = "";
  for await (const chunk of req) text += chunk;
  if (!req.url.endsWith("/runs")) return res.writeHead(200, { "content-type": "application/json" }).end("{}");
  const { path } = JSON.parse(text);
  const id = path.replace(".sh", "");
  const say = (event) => res.write(`${JSON.stringify(event)}\n`);
  res.writeHead(200, { "content-type": "application/x-ndjson" });
  if (path === "never.sh") return res.end();
  say({ type: "started", run: { id, roomId: ROOM, path, command: `bash ${path}`, startedBy: { id: "x", name: "test1" }, startedAt: new Date().toISOString() } });
  say({ type: "output", runId: id, data: "working\r\n" });
  await sleep(200);
  if (path === "killed.sh") return void res.destroy();
  if (path === "cut.sh") return res.end();
  // Quiet: the empty lines a runner sends meanwhile, one of them in two pieces with the next.
  for (let i = 0; i < 3; i += 1) res.write("\n"), await sleep(50);
  say({ type: "exit", exit: { runId: id, code: 0, reason: "exit", durationMs: 350 } });
  res.end();
});

let child, socket;
try {
  await new Promise((resolve) => runner.listen(0, "127.0.0.1", resolve));
  child = spawn(process.execPath, ["dist/main.js"], {
    cwd: fileURLToPath(new URL("../", import.meta.url)),
    env: { ...process.env, API_PORT: String(PORT), RUNNER_URL: `http://127.0.0.1:${runner.address().port}`, LOG_LEVEL: "warn" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let said = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => (said += chunk));
  for (let tries = 0; tries < 160 && child.exitCode === null && !(await fetch(`${API}/api/healthz`).then((res) => res.ok, () => false)); tries += 1) await sleep(250);
  if (child.exitCode !== null) throw new Error(`the API stopped: ${said.slice(-400)}`);

  const signedIn = await fetch(`${API}/api/auth/sign-in/email`, { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json" }, body: JSON.stringify({ email: "test1@codechatter.local", password: "codechatter123" }) });
  const cookie = signedIn.headers.getSetCookie().map((one) => one.split(";")[0]).join("; ");
  socket = io(API, { extraHeaders: { cookie, origin: ORIGIN }, transports: ["websocket"], reconnection: false });
  await new Promise((resolve, reject) => (socket.on("connect", resolve), socket.on("connect_error", reject)));
  await socket.emitWithAck("room:join", ROOM);
  const exits = [];
  socket.on("run:exit", (exit) => exits.push(exit));
  /** How the room hears a run end: every ending of it, once nothing more is coming. */
  const ending = async (path) => {
    const ack = await socket.emitWithAck("run:start", { roomId: ROOM, path, stateVector: "AA==" });
    for (let tries = 0; tries < 50 && !exits.some((exit) => exit.runId === path.replace(".sh", "")); tries += 1) await sleep(100);
    await sleep(300);
    return { ack, exits: exits.filter((exit) => exit.runId === path.replace(".sh", "")) };
  };

  for (const path of ["killed.sh", "cut.sh"]) {
    const { ack, exits: ended } = await ending(path);
    check(`${path}: the room hears it's over, once`, ack.ok && ended.length === 1, { ack, ended });
    check(`${path}: and that it didn't end by itself`, ended[0]?.reason === "error" && ended[0].code === null && /sandbox/.test(ended[0].message) && ended[0].durationMs >= 0, ended);
  }
  const quiet = await ending("quiet.sh");
  check("quiet.sh: its own ending, and no other", quiet.ack.ok && quiet.exits.length === 1 && quiet.exits[0].code === 0, quiet);
  const never = await ending("never.sh");
  check("never.sh: whoever pressed Run is told it didn't start", never.ack.ok === false && never.exits.length === 0, never);
} catch (error) {
  check("ranToTheEnd", false, error?.stack ?? String(error));
} finally {
  socket?.close();
  child?.kill();
  runner.closeAllConnections();
  runner.close();
}
const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} passed`);
process.exit(passed === results.length ? 0 : 1);
