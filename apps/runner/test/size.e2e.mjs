// How large a room's sandbox is (room-size.ts): a runner of its own (port 4209, namespace "sizetest", so the dev runner's sandboxes are untouched)
// with a usual size and a larger one. A room runs in the usual size until a call names "large" (as the API does once the owner picks it) and the
// sandbox restarts, with its files and what it installed kept. The limits are read where they count, inside the sandbox. Then the same server
// without a larger size: nothing to pick, the room that had picked it is the usual size, and a server that gives rooms more gives it to one that
// was asleep. The test's sandbox, volumes and network are removed with the room at the end, in that namespace only.
//   node --env-file=../../.env test/size.e2e.mjs        (from apps/runner, with the dev stack running; RUNNER_DRIVER=kubernetes for a cluster)
import { spawn } from "node:child_process";
import { PassThrough } from "node:stream";

import { signServiceToken } from "@codechatter/auth/service-token";
import Docker from "dockerode";
import WebSocket from "ws";

const ROOM = process.env.E2E_ROOM ?? "E2ETST"; // seeded for tests; never a room people use
const PORT = 4209;
const RUNNER = `http://127.0.0.1:${PORT}`;
const NAMESPACE = "sizetest";
const SECRET = process.env.SERVICE_SECRET;
if (!SECRET) throw new Error("SERVICE_SECRET missing (run with --env-file=../../.env)");
const USUAL = { SANDBOX_MEMORY_MB: "384", SANDBOX_CPUS: "0.5", SANDBOX_PIDS: "200" };
const LARGE = { SANDBOX_LARGE_MEMORY_MB: "640", SANDBOX_LARGE_CPUS: "1.5", SANDBOX_LARGE_PIDS: "400" };
const NONE = { SANDBOX_LARGE_MEMORY_MB: "", SANDBOX_LARGE_CPUS: "", SANDBOX_LARGE_PIDS: "" };

const results = [];
const check = (name, ok, detail = "") => {
  results.push(Boolean(ok));
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  — ${String(detail).replace(/\s+/g, " ").slice(0, 240)}` : ""}`);
};
const token = (size) => `Bearer ${signServiceToken(SECRET, { aud: "runner", sub: ROOM, uid: "e2e-user", name: "E2E", ...(size && { size }) })}`;
const call = (method, path, size, body = {}) =>
  fetch(`${RUNNER}/rooms/${ROOM}/${path}`, { method, headers: { authorization: token(size), "content-type": "application/json" }, ...(method !== "GET" && { body: JSON.stringify(body) }) });
const status = async (size) => (await call("GET", "sandbox", size)).json();

let runner = null;
let log = "";
async function start(settings) {
  runner = spawn(process.execPath, ["--import", "tsx", "--env-file-if-exists=../../.env", "src/main.ts"], {
    env: { ...process.env, RUNNER_PORT: String(PORT), SANDBOX_NAMESPACE: NAMESPACE, ...USUAL, ...NONE, ...settings },
    stdio: ["ignore", "pipe", "pipe"],
  });
  runner.stdout.on("data", (chunk) => (log += chunk));
  runner.stderr.on("data", (chunk) => (log += chunk));
  // A minute: a few seconds as a rule, and half a minute on a computer busy with other suites.
  for (let i = 0; i < 240; i++) {
    if (await fetch(`${RUNNER}/healthz`).then((r) => r.ok, () => false)) return;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`the test's own runner didn't start: ${log.slice(-300)}`);
}
async function stop() {
  const gone = new Promise((resolve) => runner.once("exit", resolve));
  runner.kill();
  await gone;
}

const docker = new Docker();
const container = docker.getContainer(`cc-${NAMESPACE}-room-${ROOM.toLowerCase()}`);
const KUBE = process.env.RUNNER_DRIVER === "kubernetes";
/** What a command in the sandbox says, as the room's own programs would, once it's done. */
async function sh(script) {
  const exec = await container.exec({ Cmd: ["sh", "-c", script], User: "ccuser", Env: ["HOME=/home/ccuser"], AttachStdout: true, AttachStderr: true });
  const stream = await exec.start({ hijack: true });
  let text = "";
  const out = new PassThrough();
  out.on("data", (chunk) => (text += chunk));
  docker.modem.demuxStream(stream, out, out);
  await new Promise((resolve) => stream.on("end", resolve));
  return text.trim();
}
async function inside() {
  const [memory, cpu, pids] = (await sh("cat /sys/fs/cgroup/memory.max /sys/fs/cgroup/cpu.max /sys/fs/cgroup/pids.max")).split("\n");
  const [quota, period] = (cpu ?? "").split(" ").map(Number);
  return { memoryMb: Number(memory) / 1048576, cpus: quota / period, pids: Number(pids) };
}
/** How many processors programs in the room think they have, asked in a terminal, as its environment is the room's. */
async function counted() {
  const ws = new WebSocket(`${RUNNER.replace("http", "ws")}/rooms/${ROOM}/terminal?session=count-${Date.now()}&cols=100&rows=30`, { headers: { authorization: token() } });
  let screen = "";
  ws.on("message", (data) => (screen += data.toString()));
  await new Promise((resolve, reject) => ws.once("open", resolve).once("error", reject));
  const ask = `echo "count=$(nproc),$(python3 -c 'import os, multiprocessing; print(os.cpu_count(), multiprocessing.cpu_count(), sep=",")')"\r`;
  for (let i = 0; i < 120 && !/count=\d+,\d+,\d+/.test(screen); i++) {
    // Until the shell is there, what's typed goes nowhere.
    if (i % 20 === 0) ws.send(JSON.stringify({ t: "in", d: ask }));
    await new Promise((r) => setTimeout(r, 250));
  }
  ws.send(JSON.stringify({ t: "in", d: "exit\r" }));
  ws.close();
  return /count=(\d+,\d+,\d+)/.exec(screen)?.[1] ?? screen.slice(-200);
}
const same = (limits, memoryMb, cpus, pids) => limits.memoryMb === memoryMb && limits.cpus === cpus && limits.pids === pids;

try {
  await start(LARGE);
  const before = await status();
  check("theSizesAreSaid", JSON.stringify(before.size) === JSON.stringify({ choice: "usual", usual: { memoryMb: 384, cpus: 0.5 }, large: { memoryMb: 640, cpus: 1.5 } }), JSON.stringify(before.size));
  await call("POST", "sandbox/restart");
  if (KUBE) {
    check("usualToBeginWith", (await status()).memory?.limitMb === 384, JSON.stringify(await status()));
    await call("POST", "sandbox/restart", "large");
    const large = await status();
    check("largeOncePicked", large.memory?.limitMb === 640 && large.processes?.limit === 400 && large.size.choice === "large", JSON.stringify(large));
    await call("POST", "sandbox/restart", "usual");
    check("andBack", (await status()).memory?.limitMb === 384);
  } else {
    const first = await inside();
    check("usualToBeginWith", same(first, 384, 0.5, 200), JSON.stringify(first));
    const few = await counted();
    check("programsCountTheRoomsProcessorsNotTheServers", few === "1,1,1", few);
    await sh("echo installed > ~/size-note; mkdir -p /workspace/node_modules/size && echo kept > /workspace/node_modules/size/note");

    await call("POST", "sandbox/restart", "large");
    const larger = await inside();
    check("largeOncePicked", same(larger, 640, 1.5, 400), JSON.stringify(larger));
    const more = await counted();
    check("andMoreInALargerRoom", more === "2,2,2", more);
    const left = await sh("cat ~/size-note /workspace/node_modules/size/note");
    check("whatItHadIsKept", left === "installed\nkept", left);
    const now = await status();
    check("thePanelSaysSo", now.size.choice === "large" && now.memory?.limitMb === 640 && now.processes?.limit === 400, JSON.stringify(now));
    // A call that names no size (the runner's own tests, say) leaves it as it was.
    await call("POST", "sandbox/restart");
    check("thePickIsRemembered", same(await inside(), 640, 1.5, 400));
    await call("POST", "sandbox/restart", "usual");
    check("andBack", same(await inside(), 384, 0.5, 200));
    await call("POST", "sandbox/restart", "large");
    await stop();

    // The server stops offering it: whoever had picked it is the usual size from the next start.
    await start({});
    const none = await status("large");
    check("nothingToPickWithoutOne", none.size.large === null && none.size.choice === "usual", JSON.stringify(none.size));
    await call("POST", "sandbox/restart", "large");
    check("aRoomThatHadItIsUsualAgain", same(await inside(), 384, 0.5, 200), JSON.stringify(await inside()));
    await container.stop({ t: 1 }).catch(() => {});
    await stop();

    // The server gives every room more: a sandbox that was asleep has it when it wakes, without anyone restarting it.
    await start({ SANDBOX_MEMORY_MB: "512" });
    const formatted = await call("POST", "format", undefined, { path: "a.py", language: "python", text: "x=1\n", tabSize: 4, insertSpaces: true });
    const woken = await inside();
    check("oneThatSleptGetsTheServersNewSize", formatted.ok && same(woken, 512, 0.5, 200), JSON.stringify(woken));
  }
} catch (error) {
  check("flowCompletes", false, error instanceof Error ? error.stack : String(error));
} finally {
  // The room's sandbox, volumes and network in this namespace only.
  await fetch(`${RUNNER}/rooms/${ROOM}`, { method: "DELETE", headers: { authorization: token() } }).catch(() => {});
  if (runner && runner.exitCode === null) await stop().catch(() => {});
  // The namespace's warm-cache volume, which every sandbox there mounts (empty here).
  await docker.getVolume(`cc-${NAMESPACE}-warm`).remove().catch(() => {});
}
const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} passed`);
process.exit(passed === results.length ? 0 : 1);
