// The Pipelines tool's side in the sandbox, the whole way through the API, in E2ETST: a pipeline read from the room's files and run stage by stage, steps side by
// side, what a step is given (the room's .env, the event), its output read as it comes, a step tried again, one that may fail, what's under finally, a stage that
// asks, runs waiting their turn, stopping once and twice, files that can't be run, and a run whose supervisor is killed. It removes what it made.
//   node --env-file=../../.env test/pipelines.e2e.mjs        (from apps/runner, with the dev stack running; the room's sandbox must have pipeline.py)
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

try {
  // Files first, so the room's sandbox has them all by the time it's asked.
  const main = pipeline("main");
  write(`${FOLDER}/.env`, "SETTING=near\n");
  write(`${FOLDER}/hello.txt`, "hello\n");
  write(
    main,
    `name: Everything
env: { SHARED: from-the-pipeline }
stages:
  - name: Side by side
    steps:
      - { name: One, run: "sleep 1.5; echo one" }
      - { name: Two, run: "sleep 1.5; echo two" }
  - name: Given
    in: ${FOLDER}
    env: { OWN: from-the-stage }
    run: |
      cat hello.txt
      echo "$SETTING/$SHARED/$OWN/$CI/$PIPELINE/$PIPELINE_TRIGGER"
      printf '\\033[31mred\\033[0m\\n'
  - name: Second time lucky
    retry: 2
    run: "test -e /tmp/again-${stamp} || { touch /tmp/again-${stamp}; echo first; exit 3; }; echo second"
  - name: May fail
    optional: true
    run: "echo not great; exit 4"
finally:
  - { name: Tidy, run: "rm -f /tmp/again-${stamp}; echo tidied" }
`,
  );
  const failing = pipeline("failing");
  write(failing, `stages:\n  - { name: Breaks, run: "echo before; false; echo after" }\n  - { name: Never, run: echo never }\nfinally:\n  - { name: Always, run: echo always }\n`);
  const asking = pipeline("asking");
  write(asking, `stages:\n  - { name: Deploy, ask: "Deploy it?", run: echo deployed }\n`);
  const slow = pipeline("slow");
  write(slow, `stages:\n  - { name: Slow, run: "for i in $(seq 1 60); do echo line $i; sleep 0.5; done" }\nfinally:\n  - { name: Slow too, run: "echo tidying; sleep 30" }\n`);
  const bad = pipeline("bad");
  write(bad, `stages:\n  - { name: Oops, rum: echo }\n`);

  // --- Reading ---
  const read = await listed(main);
  check("A pipeline is read from the room's files", read?.name === "Everything" && read.stages.length === 5 && read.stages.at(-1).last && !read.on && read.last === null, read);
  check("One without a name has its file's", (await listed(failing))?.name === `failing-${stamp}`);
  const wrong = await listed(bad, () => true);
  check("One with a mistake says what it is, and the others are read still", /rum/.test(wrong?.problem ?? ""), wrong);
  const refused = await ask({ op: "start", path: bad });
  check("It isn't run, and says why", refused.status === 409 && /rum/.test(refused.body.detail), refused);
  check("Nor is one that isn't there, or a file that's no pipeline", (await ask({ op: "start", path: "pipelines/none.yaml" })).status === 409 && (await ask({ op: "start", path: `${FOLDER}/hello.txt` })).status === 400);
  check("A browser can't say that something else started it", (await runOf((await ask({ op: "start", path: failing, trigger: "schedule" })).body.id)).trigger === "manual");

  // --- Running ---
  const id = await start(main);
  const done = await until(() => runOf(id), isOver, 40_000);
  const [together, given, again, optional, tidy] = done.stages;
  check("It passes, with a warning for the step that may fail", done.state === "warned" && done.by && optional.state === "warned" && optional.steps[0].state === "warned" && /exit code 4/.test(optional.steps[0].message), done);
  check("Its steps side by side go at the same time", together.finishedAt - together.startedAt < 2900 && together.steps.every((step) => step.state === "succeeded"), together);
  const text = (await logOf(id, "1-0")).text;
  check("A step runs in its folder, with the room's .env, its pipeline's variables and its own", text.includes("hello\n") && text.includes("near/from-the-pipeline/from-the-stage/true/Everything/manual"), text);
  check("Its output has no colour codes in it", text.includes("\nred\n"), JSON.stringify(text));
  check("A step is tried again as often as it says", again.state === "succeeded" && again.steps[0].tries === 2 && /first[\s\S]*second/.test((await logOf(id, "2-0")).text), again);
  check("What's under finally runs last", tidy.state === "succeeded" && tidy.startedAt >= optional.finishedAt);
  check("Commands and variables aren't kept with what a run answers", !JSON.stringify(done).includes("from-the-stage"));

  const failed = await until(async () => (await ask({ op: "runs", path: failing })).body.runs?.[0], (run) => run && isOver(run), 20_000);
  const broken = await runOf(failed.id);
  check("A command that fails stops its step there, and the stages after it", broken.state === "failed" && (await logOf(failed.id, "0-0")).text === "before\n" && broken.stages[1].state === "skipped", broken);
  check("What's under finally runs all the same, and the run says which stage failed", broken.stages[2].state === "succeeded" && /Breaks/.test(broken.message ?? ""), broken.message);

  // --- Asking ---
  const question = await start(asking);
  const asked = await until(() => runOf(question), (run) => run.state === "asking");
  check("A stage that asks waits for an answer", asked.state === "asking" && asked.stages[0].ask === "Deploy it?" && asked.stages[0].steps[0].startedAt === null, asked);
  const behind = await start(failing);
  const status = (await ask({ op: "status" })).body;
  check("Another run waits its turn meanwhile", status.running?.id === question && status.waiting.some((run) => run.id === behind), status);
  check("Someone answers yes, and it goes on", (await ask({ op: "answer", id: question, stage: 0, yes: true })).status === 200 && (await until(() => runOf(question), isOver)).stages[0].answer?.yes === true && (await logOf(question, "0-0")).text === "deployed\n");
  check("Answering again is refused", (await ask({ op: "answer", id: question, stage: 0, yes: false })).status === 409);
  check("The one that waited runs then", isOver(await until(() => runOf(behind), isOver)));
  const no = await start(asking);
  await until(() => runOf(no), (run) => run.state === "asking");
  await ask({ op: "answer", id: no, stage: 0, yes: false });
  const declined = await until(() => runOf(no), isOver);
  check("A no stops it, with nothing run", declined.state === "stopped" && declined.stages[0].steps[0].startedAt === null, declined);

  // --- Reading along, and stopping ---
  const long = await start(slow);
  const early = await until(() => logOf(long, "0-0"), (log) => log.text?.includes("line 2\n"));
  const next = await until(() => logOf(long, "0-0", early.next), (log) => log.text.length > 0);
  check("Output is read as it comes, each part once", early.text.startsWith("line 1\n") && next.from === early.next && !next.text.includes("line 1\n") && /^line \d+\n/.test(next.text), { early, next });
  await ask({ op: "stop", id: long });
  const stopping = await until(() => runOf(long), (run) => run.stages[1].state === "running");
  check("Stop ends what's running, and what's under finally still runs", stopping.stopping && stopping.stages[0].state === "stopped" && stopping.stages[1].state === "running", stopping);
  await ask({ op: "stop", id: long });
  const stopped = await until(() => runOf(long), isOver, 15_000);
  check("Stop again ends that, too", stopped.state === "stopped" && stopped.finishedAt - stopped.startedAt < 15_000 && /Stopped/.test(stopped.message ?? ""), stopped);

  // --- When it's cut off ---
  const lost = await start(slow);
  await until(() => runOf(lost), (run) => run.stages?.[0].state === "running");
  const killer = `${FOLDER}/kill.sh`;
  write(killer, "pkill -9 -f 'pipeline.py --supervise'; echo killed\n");
  await sleep(1500);
  await fetch(`${RUNNER}/rooms/${ROOM}/runs`, { method: "POST", headers: { authorization: `Bearer ${signServiceToken(SECRET, { aud: "runner", sub: ROOM, uid: "e2e-user", name: "E2E" })}`, "content-type": "application/json" }, body: JSON.stringify({ path: killer, stateVector: Buffer.from(Y.encodeStateVector(doc)).toString("base64") }), signal: AbortSignal.timeout(60_000) }).then((answer) => answer.text());
  const cut = await until(() => runOf(lost), isOver, 40_000);
  check("A run whose supervisor is gone says it was cut off, and doesn't hold up the next", cut.state === "lost" && (await until(async () => runOf(await start(asking)), (run) => run.id, 5000)).id, cut);
  for (const run of [(await ask({ op: "status" })).body.running, ...((await ask({ op: "status" })).body.waiting ?? [])].filter(Boolean)) await ask({ op: "stop", id: run.id });

  // --- The file changed ---
  write(failing, `name: Mended\non: { schedule: "0 2 * * *", commit: yes }\nstages:\n  - { name: Fine, run: echo fine }\n`);
  const mended = await listed(failing, (one) => one.name === "Mended");
  check("A changed file is read as it is now, with what starts it", mended?.on?.schedule === "0 2 * * *" && mended.on.commit === true && mended.on.timezone === "UTC", mended);
  check("An earlier run keeps the name it had", (await runOf(failed.id)).name === `failing-${stamp}`);
} catch (error) {
  check("Nothing threw", false, String(error.stack));
} finally {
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
