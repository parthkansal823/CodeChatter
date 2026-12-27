// What rooms' containers run with (SANDBOX_RUNTIME, src/runtime.ts): runners of its own, one after another (port 4206, namespace "rttest", so the dev
// runner's sandboxes are untouched). A runtime Docker doesn't have starts nothing and says why. Then a room moves to gVisor: made with Docker's own
// runtime, with a database, and opened by a runner with SANDBOX_RUNTIME=runsc, its sandbox and database are made again behind a kernel of their own,
// with the files and the data they had. The second part needs a Docker with gVisor (docs/deploy.md) and says so without one.
//   node --env-file=../../.env test/runtime.e2e.mjs        (from apps/runner, with the dev stack running; DOCKER_HOST for another Docker)
import { spawn } from "node:child_process";
import { release } from "node:os";
import { PassThrough } from "node:stream";

import { signServiceToken } from "@codechatter/auth/service-token";
import Docker from "dockerode";

const ROOM = process.env.E2E_ROOM ?? "E2ETST"; // seeded for tests; never a room people use
const PORT = 4206;
const RUNNER = `http://127.0.0.1:${PORT}`;
const NAMESPACE = "rttest";
const IMAGE = "codechatter-sandbox:dev";
const GVISOR = "runsc";
const SECRET = process.env.SERVICE_SECRET;
if (!SECRET) throw new Error("SERVICE_SECRET missing (run with --env-file=../../.env)");

const results = [];
const check = (name, ok, detail = "") => {
  results.push(Boolean(ok));
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  — ${String(detail).replace(/\s+/g, " ").slice(0, 240)}` : ""}`);
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const call = async (method, path, body) => {
  const res = await fetch(`${RUNNER}/rooms/${ROOM}${path && `/${path}`}`, {
    method,
    headers: { authorization: `Bearer ${signServiceToken(SECRET, { aud: "runner", sub: ROOM, uid: "e2e-user", name: "E2E" })}`, "content-type": "application/json" },
    ...(method !== "GET" && { body: JSON.stringify(body ?? {}) }),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const docker = new Docker();
const container = (what) => docker.getContainer(`cc-${NAMESPACE}-${what}-${ROOM.toLowerCase()}`);

/** A program's output in one of the room's containers. */
async function inside(what, cmd, user) {
  const exec = await container(what).exec({ Cmd: cmd, ...(user && { User: user }), AttachStdout: true, AttachStderr: true });
  const stream = await exec.start({});
  let text = "";
  const out = new PassThrough().on("data", (chunk) => (text += chunk));
  docker.modem.demuxStream(stream, out, out);
  await new Promise((resolve) => stream.on("end", resolve));
  return text.trim();
}
const sql = (query) => inside("postgres", ["psql", "-U", "app", "-d", "app", "-Atc", query]);
/** Whether the sandbox's own user reaches PostgreSQL by its name. */
const byName = () =>
  inside("room", ["node", "-e", 'const s = require("net").connect(5432, "postgres", () => { console.log("reached"); s.end(); }); s.on("error", (e) => console.log(e.code)); s.setTimeout(5000, () => { console.log("timed out"); s.destroy(); })'], "10001");

async function databaseUp() {
  let list = [];
  for (let i = 0; i < 60; i++) {
    list = (await call("GET", "databases")).body ?? [];
    if (list.find((d) => d.kind === "postgres")?.state === "running") return true;
    await sleep(1000);
  }
  return false;
}

let runner = null;
let log = "";
async function start(runtime) {
  log = "";
  runner = spawn(process.execPath, ["--import", "tsx", "--env-file-if-exists=../../.env", "src/main.ts"], {
    env: { ...process.env, RUNNER_PORT: String(PORT), RUNNER_DRIVER: "docker", SANDBOX_NAMESPACE: NAMESPACE, SANDBOX_IMAGE: IMAGE, SANDBOX_DEV_SCRIPTS: "off", SANDBOX_RUNTIME: runtime },
    stdio: ["ignore", "pipe", "pipe"],
  });
  runner.stdout.on("data", (chunk) => (log += chunk));
  runner.stderr.on("data", (chunk) => (log += chunk));
  for (let i = 0; i < 60 && !(await fetch(`${RUNNER}/healthz`).then((r) => r.ok, () => false)); i++) await sleep(500);
}
/** The room's containers, volumes and network in this namespace only. */
const cleanUp = () => call("DELETE", "").catch(() => {});
async function stop() {
  if (!runner) return;
  const gone = new Promise((resolve) => runner.once("exit", resolve));
  if (process.platform === "win32") spawn("taskkill", ["/pid", String(runner.pid), "/t", "/f"]);
  else runner.kill("SIGKILL"); // as a crash would: its containers stay up
  await gone;
  runner = null;
}

try {
  await start("no-such-runtime");
  check("aMissingRuntimeIsSaidAtTheStart", log.includes('"no-such-runtime"') && log.includes("SANDBOX_RUNTIME"), log.split("\n").find((line) => line.includes("no-such")));
  const refused = await call("POST", "sandbox/restart");
  check("nothingStartsWithoutIt", refused.status >= 400 && !(await container("room").inspect().catch(() => null)), `${refused.status} ${JSON.stringify(refused.body)}`);
  check("andTheRoomIsToldWhy", /no-such-runtime/.test(refused.body?.error ?? ""), refused.body?.error);
  await cleanUp();
  await stop();

  const runtimes = Object.keys((await docker.info()).Runtimes ?? {});
  if (!runtimes.includes(GVISOR)) console.log(`SKIP  this Docker has no ${GVISOR} (${runtimes.join(", ")}), so rooms can't move to it`);
  else {
    await start("");
    await call("POST", "sandbox/restart");
    await call("POST", "databases/postgres");
    check("aRoomOnDockersOwnRuntime", (await databaseUp()) && (await byName()) === "reached", log.slice(-200));
    await inside("room", ["sh", "-c", "echo kept > /home/ccuser/moved.txt"], "10001");
    await sql("create table moved (word text); insert into moved values ('kept')");
    const before = await inside("room", ["uname", "-r"]);
    await stop();

    await start(GVISOR);
    check("theRunnerSaysWhichRuntime", (await fetch(`${RUNNER}/healthz`).then((r) => r.json())).ownKernel === true && log.includes(`sandboxes run with ${GVISOR}`));
    // Someone opens the room: its containers are still up, as the last runner left them.
    await call("GET", "sandbox");
    await call("POST", "sandbox/restart");
    const sandbox = await container("room").inspect();
    const after = await inside("room", ["uname", "-r"]);
    check("theSandboxHasAKernelOfItsOwn", sandbox.HostConfig.Runtime === GVISOR && after !== before && after !== release() && after.includes("gvisor"), `${before} → ${after}`);
    check("withTheHomeFolderItHad", (await inside("room", ["cat", "/home/ccuser/moved.txt"], "10001")) === "kept");

    let database = null;
    for (let i = 0; i < 60 && database?.HostConfig.Runtime !== GVISOR; i++) {
      database = await container("postgres").inspect().catch(() => null);
      await sleep(1000);
    }
    check("itsDatabaseMovedToo", database?.HostConfig.Runtime === GVISOR && (await databaseUp()), database?.HostConfig.Runtime);
    check("withItsData", (await sql("select word from moved")) === "kept");
    check("andIsReachedByName", (await byName()) === "reached", await byName());

    // Its limit on processes is met inside, and the sandbox stays up; the count is of the room's processes, not gVisor's threads.
    const use = async () => (await call("GET", "sandbox")).body?.processes;
    await inside("room", ["sh", "-c", "for i in $(seq 1 40); do sleep 30 >/dev/null 2>&1 & done"], "10001");
    const busy = await use();
    check("processesAreCountedInside", busy?.current >= 40 && busy.current < 80, JSON.stringify(busy));
    const spent = await inside("room", ["sh", "-c", "for i in $(seq 1 2000); do sleep 30 >/dev/null 2>&1 & done"], "10001");
    check("runningOutIsRefusedInside", /fork/i.test(spent) && (await container("room").inspect()).State.Running, spent.slice(-80));
  }
} catch (error) {
  check("flowCompletes", false, `${error instanceof Error ? error.stack : error} ${log.slice(-300)}`);
} finally {
  if (runner) await cleanUp();
  await stop();
  await sleep(500);
  await docker.getVolume(`cc-${NAMESPACE}-warm`).remove().catch(() => {});
}
const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} passed`);
setTimeout(() => process.exit(passed === results.length ? 0 : 1), 500);
