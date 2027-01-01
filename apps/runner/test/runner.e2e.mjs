// Runner end-to-end: real collab server, real runner, real Docker sandbox.
//   node --env-file=../../.env test/runner.e2e.mjs      (from apps/runner, with `pnpm dev` running)
// Joins the test room (E2ETST) as a service peer (like the runner does), writes files
// into it, and drives runs and a terminal through the runner's internal API.
import { signServiceToken } from "@codechatter/auth/service-token";
import { createFileAtPath, filesDocName, findByPath, textOf, trash } from "@codechatter/workspace-model";
import { HocuspocusProvider, HocuspocusProviderWebsocket } from "@hocuspocus/provider";
import WebSocket from "ws";
import * as Y from "yjs";

const ROOM = process.env.E2E_ROOM ?? "E2ETST"; // seeded for tests; never a room people use
const RUNNER = process.env.RUNNER_URL ?? "http://127.0.0.1:4200";
const COLLAB = process.env.COLLAB_INTERNAL_URL ?? "ws://127.0.0.1:4100";
const SECRET = process.env.SERVICE_SECRET;
if (!SECRET) throw new Error("SERVICE_SECRET missing (run with --env-file=../../.env)");

const results = [];
const record = (name, ok, detail = "") => {
  results.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  — ${String(detail).replace(/\s+/g, " ").slice(0, 140)}` : ""}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const token = () => `Bearer ${signServiceToken(SECRET, { aud: "runner", sub: ROOM, uid: "e2e-user", name: "E2E" })}`;

// --- a peer on the room's files document ------------------------------------
const doc = new Y.Doc();
const docName = filesDocName(ROOM);
const socket = new HocuspocusProviderWebsocket({ url: COLLAB, WebSocketPolyfill: WebSocket, maxAttempts: 3 });
const provider = new HocuspocusProvider({ websocketProvider: socket, name: docName, document: doc, token: () => signServiceToken(SECRET, { aud: "collab", sub: docName }) });
provider.attach();
await new Promise((resolve, reject) => {
  provider.on("synced", resolve);
  setTimeout(() => reject(new Error("collab sync timed out (is the collab server running with SERVICE_SECRET?)")), 15000);
});
record("serviceTokenOpensRoomDoc", true, docName);

const dir = `e2e-${Date.now().toString(36)}`;
const { ownKernel } = await fetch(`${RUNNER}/healthz`).then((r) => r.json());
const put = (name, content) => createFileAtPath(doc, `${dir}/${name}`, content, null);
const stateVector = () => Buffer.from(Y.encodeStateVector(doc)).toString("base64");

/** Start a run and collect its NDJSON events. `onStarted(runId)` can send input or stop. One that never ends fails its own check, by name, and the rest go on. */
async function run(path, { onStarted, timeoutMs = 60000 } = {}) {
  const events = [];
  let output = "";
  try {
    const res = await fetch(`${RUNNER}/rooms/${ROOM}/runs`, {
      method: "POST",
      headers: { authorization: token(), "content-type": "application/json" },
      body: JSON.stringify({ path, stateVector: stateVector() }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    let buffer = "";
    const decoder = new TextDecoder();
    for await (const chunk of res.body) {
      buffer += decoder.decode(chunk, { stream: true });
      let i;
      while ((i = buffer.indexOf("\n")) !== -1) {
        const event = JSON.parse(buffer.slice(0, i) || "{}");
        buffer = buffer.slice(i + 1);
        events.push(event);
        if (event.type === "output") output += event.data.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "");
        if (event.type === "started" && onStarted) void onStarted(event.run.id);
      }
    }
  } catch (error) {
    if (error.name !== "TimeoutError") throw error;
    return { events, output, error: `${path} hadn't ended after ${timeoutMs / 1000} s` };
  }
  const exit = events.find((e) => e.type === "exit")?.exit;
  const error = events.find((e) => e.type === "error")?.message;
  return { events, output, exit, error };
}
const post = (path, body) =>
  fetch(`${RUNNER}/rooms/${ROOM}${path}`, { method: "POST", headers: { authorization: token(), "content-type": "application/json" }, body: JSON.stringify(body) });

try {
  // 1. Auth: no token, wrong room.
  const anonymous = await fetch(`${RUNNER}/rooms/${ROOM}/runs/current`);
  const wrongRoom = await fetch(`${RUNNER}/rooms/ZZZZZZ/runs/current`, { headers: { authorization: token() } });
  record("rejectsMissingOrForeignToken", anonymous.status === 401 && wrongRoom.status === 401, `${anonymous.status}/${wrongRoom.status}`);

  // 2. A file created a moment ago runs (state-vector barrier), and fast.
  put("hello.py", 'print("hello from the sandbox", 6 * 7)\n');
  const t0 = Date.now();
  const hello = await run(`${dir}/hello.py`);
  record("runsJustCreatedPython", hello.output.includes("hello from the sandbox 42") && hello.exit?.code === 0, `${Date.now() - t0}ms ${hello.error ?? ""} ${hello.output}`);

  // 3. Every sandbox language.
  put("hello.js", 'console.log("js", [1, 2, 3].map((x) => x * 2).join(","));\n');
  put("hello.ts", 'enum Color { Red = "red" }\nconst n: number = 5;\nconsole.log("ts", Color.Red, n * 2);\n');
  put("hello.c", '#include <stdio.h>\nint main(void) { printf("c %d\\n", 40 + 2); return 0; }\n');
  put("hello.cpp", '#include <iostream>\n#include <vector>\nint main() { std::vector<int> v{1,2,3}; std::cout << "cpp " << v.size() << "\\n"; }\n');
  put("Hello.java", 'public class Hello { public static void main(String[] a) { System.out.println("java " + (20 + 22)); } }\n');
  put("hello.sh", 'echo "bash $((6 * 7))"\n');
  for (const [file, expected] of [
    ["hello.js", "js 2,4,6"],
    ["hello.ts", "ts red 10"],
    ["hello.c", "c 42"],
    ["hello.cpp", "cpp 3"],
    ["Hello.java", "java 42"],
    ["hello.sh", "bash 42"],
  ]) {
    const r = await run(`${dir}/${file}`, { timeoutMs: 120000 });
    record(`runs ${file}`, r.output.includes(expected) && r.exit?.code === 0, `${r.error ?? ""} ${r.output}`);
  }

  // 4. Security: no server secrets, no network, not root.
  put(
    "probe.py",
    [
      "import os, socket",
      "print('ENV', ','.join(sorted(os.environ)))",
      "from urllib.parse import urlparse",
      "print('DBHOST', urlparse(os.environ.get('DATABASE_URL', '')).hostname)",
      "print('UID', os.getuid())",
      "try:",
      "    socket.create_connection(('1.1.1.1', 53), timeout=2); print('NET open')",
      "except OSError:",
      "    print('NET blocked')",
      "try:",
      "    open('/etc/hacked', 'w'); print('ROOT writable')",
      "except OSError:",
      "    print('ROOT readonly')",
    ].join("\n"),
  );
  const probe = await run(`${dir}/probe.py`);
  const envLine = /ENV (.*)/.exec(probe.output)?.[1] ?? "";
  // The room's own database settings are there on purpose (one-click databases); nothing of the server's is.
  const ROOM_DB_ENV = new Set(["DATABASE_URL", "POSTGRES_URL", "MYSQL_URL", "MARIADB_URL", "MONGODB_URL", "REDIS_URL", "PGHOST", "PGUSER", "PGDATABASE", "PGPASSWORD", "MYSQL_PWD"]);
  const leaked = envLine.trim().split(",").filter((name) => !ROOM_DB_ENV.has(name) && /SECRET|DATABASE|VALKEY|SMTP|TOKEN|PASS/.test(name));
  const dbHost = /DBHOST (\S+)/.exec(probe.output)?.[1];
  record("noSecretsInSandboxEnv", envLine && leaked.length === 0 && dbHost === "postgres", `leaked: ${leaked.join(",") || "none"}; DATABASE_URL host: ${dbHost}`);
  record("noNetworkInSandbox", probe.output.includes("NET blocked"));
  // Docker runs user code as 10001; Kubernetes as the room's own user (100000 and up).
  const uid = Number(/UID (\d+)/.exec(probe.output)?.[1] ?? 0);
  record("userCodeIsNotRootAndRootfsReadonly", (uid === 10001 || uid >= 100_000) && probe.output.includes("ROOT readonly"), `uid ${uid}`);

  // 5. Typed input reaches the program (only from the person who started it).
  put("ask.py", 'name = input("Your name? ")\nprint("Hi", name)\n');
  const asked = await run(`${dir}/ask.py`, {
    onStarted: async (runId) => {
      await sleep(800);
      await post("/runs/input", { runId, data: "Ananya\r" });
    },
  });
  record("stdinReachesProgram", asked.output.includes("Hi Ananya"), asked.output);

  // 6. Files a program writes appear in the room (up-sync).
  put("writer.py", `import os\nos.makedirs("${dir}/out", exist_ok=True)\nwith open("${dir}/out/result.txt", "w") as f:\n    f.write("sum=" + str(sum(range(10))))\n`);
  await run(`${dir}/writer.py`);
  let synced = null;
  for (let i = 0; i < 20 && !synced; i++) {
    await sleep(250);
    const node = findByPath(doc, `${dir}/out/result.txt`);
    if (node) synced = textOf(doc, node.id)?.toString();
  }
  record("programOutputFileSyncsIntoRoom", synced === "sum=45", synced ?? "not synced");

  // 7. Edits in the room reach the sandbox without a run (down-sync), seen from a terminal.
  const ws = new WebSocket(`${RUNNER.replace("http", "ws")}/rooms/${ROOM}/terminal?session=e2e&cols=100&rows=30`, { headers: { authorization: token() } });
  let screen = "";
  let status = "";
  ws.on("message", (data, isBinary) => {
    if (isBinary) screen += data.toString();
    else status = JSON.parse(data.toString()).state;
  });
  await new Promise((resolve) => ws.once("open", resolve));
  for (let i = 0; i < 40 && status !== "ready"; i++) await sleep(250);
  await sleep(700);
  const type = (text) => ws.send(JSON.stringify({ t: "in", d: text }));
  put("note.txt", "from the editor\n");
  await sleep(600);
  type(`cat ${dir}/note.txt && echo "calc=$((6*7))"\r`);
  await sleep(1500);
  record("terminalRunsCommands", screen.includes("calc=42"), screen.slice(-160));
  record("roomEditsReachSandboxLive", screen.includes("from the editor"));

  // 8. Files made in the terminal appear in the room.
  type(`echo 'made in terminal' > ${dir}/term.txt\r`);
  let fromTerminal = null;
  for (let i = 0; i < 20 && !fromTerminal; i++) {
    await sleep(250);
    const node = findByPath(doc, `${dir}/term.txt`);
    if (node) fromTerminal = textOf(doc, node.id)?.toString();
  }
  record("terminalFilesSyncIntoRoom", fromTerminal === "made in terminal\n", JSON.stringify(fromTerminal));

  // 8b. The terminal stays inside the workspace: cd explains, and the kernel (cc-jail) denies the rest.
  // gVisor's kernel has no Landlock, so cc-jail can't there: the read-only system can be looked at, and nothing of it changed.
  const mark = screen.length;
  type(`cd .. ; ls / ; cat /opt/ccagent/agent.mjs | tail -c 20 ; echo x > /opt/ccagent/x ; echo "end=$((2+3))"\r`);
  for (let i = 0; i < 20 && !screen.slice(mark).includes("end=5"); i++) await sleep(250);
  const jailed = screen.slice(mark);
  record(
    "terminalStaysInWorkspace",
    jailed.includes("outside the workspace") &&
      (ownKernel ? /Permission denied|Read-only file system/.test(jailed) : (jailed.match(/Permission denied/g) ?? []).length >= 2 && !jailed.includes("lib64")),
    jailed.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").slice(-200),
  );

  // 9. tmux keeps the session: reconnect and find the earlier output.
  ws.close();
  await sleep(500);
  const ws2 = new WebSocket(`${RUNNER.replace("http", "ws")}/rooms/${ROOM}/terminal?session=e2e&cols=100&rows=30`, { headers: { authorization: token() } });
  let screen2 = "";
  ws2.on("message", (data, isBinary) => isBinary && (screen2 += data.toString()));
  await new Promise((resolve) => ws2.once("open", resolve));
  await sleep(2000);
  record("terminalSurvivesReconnect", screen2.includes("calc=42"), screen2.slice(-120));
  ws2.close();

  // 9b. Ready means typing is safe: a Ctrl+C the moment it says so (what a task sends first) used to end a new terminal still opening.
  const survived = await Promise.all(
    Array.from({ length: 6 }, async (_, i) => {
      const fresh = new WebSocket(`${RUNNER.replace("http", "ws")}/rooms/${ROOM}/terminal?session=e2e-fresh-${dir}-${i}&cols=100&rows=30`, { headers: { authorization: token() } });
      let shown = "";
      fresh.on("message", (data, isBinary) => {
        if (isBinary) shown += data.toString();
        else if (JSON.parse(data.toString()).state === "ready") {
          fresh.send(JSON.stringify({ t: "in", d: "\x03" }));
          setTimeout(() => fresh.send(JSON.stringify({ t: "in", d: 'echo "alive=$((40+2))"\r' })), 300);
        }
      });
      for (let tries = 0; tries < 60 && !shown.includes("alive=42"); tries++) await sleep(250);
      const alive = shown.includes("alive=42");
      if (fresh.readyState === WebSocket.OPEN) fresh.send(JSON.stringify({ t: "in", d: "exit\r" })); // nobody comes back to these
      await sleep(300);
      fresh.close();
      return alive;
    }),
  );
  record("readyTerminalSurvivesCtrlC", survived.every(Boolean), `${survived.filter(Boolean).length} of ${survived.length}`);

  // 10. Stop ends a program that never finishes.
  put("forever.py", "import time\nwhile True:\n    print('tick', flush=True)\n    time.sleep(0.2)\n");
  const stopped = await run(`${dir}/forever.py`, {
    onStarted: async () => {
      await sleep(1200);
      await post("/runs/stop", {});
    },
  });
  record("stopEndsRun", stopped.exit?.reason === "stopped" && stopped.output.includes("tick"), JSON.stringify(stopped.exit));

  // 10b. Also one that takes no notice of Ctrl-C and the terminal going away.
  put("stubborn.py", "import signal, time\nfor s in (signal.SIGINT, signal.SIGHUP, signal.SIGTERM):\n    signal.signal(s, signal.SIG_IGN)\nprint('here I stay', flush=True)\ntime.sleep(300)\n");
  const stubborn = await run(`${dir}/stubborn.py`, {
    onStarted: async () => {
      await sleep(1200);
      await post("/runs/stop", {});
    },
  });
  put("who.sh", "ps -eo args | grep -c '[s]tubborn.py'\n");
  const survivors = await run(`${dir}/who.sh`);
  record("stopEndsStubbornRun", stubborn.exit?.reason === "stopped" && stubborn.output.includes("here I stay") && survivors.output.trim() === "0", `${JSON.stringify(stubborn.exit)}; still there: ${survivors.output}`);

  // 10c. A program is given the .env beside it. What the sandbox sets already stays, but for what it only fills in.
  put(".env", "GREETING='hi $HOME there' # for the test\nHOME=/nowhere\nOPENAI_API_KEY=mine\n");
  put("settings.py", "import os\nprint('|'.join(os.environ[name] for name in ('GREETING', 'HOME', 'OPENAI_API_KEY')))\n");
  const settings = await run(`${dir}/settings.py`);
  record("runGetsDotEnv", settings.output.includes("hi $HOME there|/home/ccuser|mine"), settings.error ?? settings.output);

  // 11. A fork bomb can't take the sandbox down for good.
  // setsid escapes the run's session, so Stop's Ctrl-C and the hangup at exit can't reach it.
  put("bomb.sh", "setsid bash -c ':(){ :|:& };:' >/dev/null 2>&1 &\nsleep 2\necho bomb planted\n");
  const bomb = await run(`${dir}/bomb.sh`, { timeoutMs: 90000 });
  // The bomb may still be growing: that Run finds no room for a process and restarts the sandbox, and says so.
  let after = await run(`${dir}/hello.py`, { timeoutMs: 90000 });
  if (after.exit?.reason === "reset" && /ran out of processes and was restarted/.test(after.exit.message ?? "")) after = await run(`${dir}/hello.py`, { timeoutMs: 90000 });
  record("recoversFromForkBomb", after.output.includes("hello from the sandbox 42"), `bomb exit ${JSON.stringify(bomb.exit)}; after: ${after.error ?? after.output}`);

  // 11b. Running out of memory: Docker kills the program; Kubernetes (1.32+), and gVisor on some
  // servers, the whole container, agent and terminals too. Either way the next run works.
  put("hog.py", "chunks = []\nfor _ in range(64):\n    chunks.append(b'x' * (64 * 1024 * 1024))\nprint('survived')\n");
  const hog = await run(`${dir}/hog.py`, { timeoutMs: 120000 });
  const afterHog = await run(`${dir}/hello.py`, { timeoutMs: 180000 });
  record(
    "recoversFromOutOfMemory",
    !hog.output.includes("survived") && afterHog.output.includes("hello from the sandbox 42"),
    `hog exit ${JSON.stringify(hog.exit ?? hog.error)}; after: ${afterHog.error ?? afterHog.output}`,
  );

  // 11c. A folder a program made for itself alone doesn't stop the room's files reaching the sandbox.
  put("closed.sh", `mkdir -m 755 "${dir}/closed" && (umask 022; echo mine > "${dir}/closed/mine.txt")\n`);
  await run(`${dir}/closed.sh`);
  let mine = null;
  for (let tries = 0; tries < 50 && !(mine = findByPath(doc, `${dir}/closed/mine.txt`)); tries += 1) await sleep(100);
  if (mine) trash(doc, mine.id);
  put("closed/yours.txt", "yours\n");
  put("list.sh", `ls "${dir}/closed"\n`);
  const listed = await run(`${dir}/list.sh`);
  record("aProgramsOwnFolderStaysInSync", Boolean(mine) && listed.output.trim() === "yours.txt", listed.error ?? listed.output);

  // 11d. Folders removed in the sandbox go from the room too; one that's only been emptied stays.
  put("tree/deep/one.txt", "1\n");
  put("emptied/two.txt", "2\n");
  put("clear.sh", `rm -r "${dir}/tree"; rm "${dir}/emptied/two.txt"\n`);
  await run(`${dir}/clear.sh`);
  for (let tries = 0; tries < 50 && (findByPath(doc, `${dir}/tree`) || findByPath(doc, `${dir}/emptied/two.txt`)); tries += 1) await sleep(100);
  const left = ["tree", "tree/deep", "tree/deep/one.txt", "emptied", "emptied/two.txt"].filter((path) => findByPath(doc, `${dir}/${path}`));
  record("aRemovedFolderGoesFromTheRoom", left.join() === "emptied", `left: ${left.join(", ") || "nothing"}`);

  // And one that a program makes again at once, as Expo does with android/, keeps what's put in it, however the moments fall.
  put(
    "again.sh",
    `cd "${dir}"; lost=0; for wait in 0.05 0.1 0.15 0.2 0.25 0.3 0.35 0.4; do mkdir -p made/a/b/c; echo 1 > made/a/b/c/one.txt; sleep 0.6; rm -r made; sleep $wait; mkdir -p made/a/b/c; for n in 1 2 3 4; do echo $n > made/a/b/c/$n.txt 2>/dev/null; sleep 0.05; done; sleep 0.4; [ "$(ls made/a/b/c 2>/dev/null | wc -l)" = 4 ] || lost=$((lost+1)); rm -rf made; sleep 0.4; done; echo "lost $lost"\n`,
  );
  const again = await run(`${dir}/again.sh`);
  record("aFolderMadeAgainKeepsItsFiles", again.output.includes("lost 0"), again.error ?? again.output);

  // 11e. A program that prints nothing: the answer still says something now and then, or whoever reads it would take the program for gone.
  put("quiet.sh", "sleep 17\necho over\n");
  const quiet = await fetch(`${RUNNER}/rooms/${ROOM}/runs`, { method: "POST", headers: { authorization: token(), "content-type": "application/json" }, body: JSON.stringify({ path: `${dir}/quiet.sh`, stateVector: stateVector() }) });
  const said = (await quiet.text()).split("\n");
  record("aQuietRunIsntTakenForGone", said.findIndex((line, at) => at > 0 && !line) < said.findIndex((line) => line.includes("over")) && said.some((line) => line.includes('"exit"')), said.join("|"));

  // 12. Unsupported files get a clear message.
  put("notes.md", "# hi\n");
  const md = await run(`${dir}/notes.md`);
  record("unsupportedFileExplained", /Nothing says how to run/.test(md.error ?? ""), md.error);
} finally {
  const folder = findByPath(doc, dir);
  if (folder) trash(doc, folder.id);
  await sleep(800);
  provider.destroy();
  socket.destroy();
}

const failed = results.filter((ok) => !ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
