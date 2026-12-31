// The Pipelines tool's side in the sandbox, the whole way through the API, in E2ETST: a pipeline read from the room's files and run stage by stage, steps side by
// side, what a step is given (the room's .env, the event), its output read as it comes, a step tried again, one that may fail, what's under finally, a stage that
// asks, runs waiting their turn, stopping once and twice, files that can't be run, a run whose supervisor is killed, files kept with a run and downloaded, and
// stages that run only when, and a command run once for each of a matrix. It removes what it made.
//   node --env-file=../../.env test/pipelines.e2e.mjs        (from apps/runner, with the dev stack running; the room's sandbox must have pipeline.py)
import { inflateRawSync } from "node:zlib";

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

/** What a step kept: how the server answered, and the zip's files by name. */
async function kept(run, step, headers = { cookie: [...cookies].map(([name, value]) => `${name}=${value}`).join("; ") }) {
  const response = await fetch(`${BASE}/api/rooms/${ROOM}/pipelines/runs/${run}/kept/${step}`, { headers, signal: AbortSignal.timeout(30_000) });
  const zip = Buffer.from(await response.arrayBuffer());
  const files = {};
  if (response.status !== 200) return { status: response.status, files, detail: zip.toString() };
  // The list at the zip's end says where each file is.
  const end = zip.lastIndexOf("PK\x05\x06");
  for (let at = zip.readUInt32LE(end + 16), left = zip.readUInt16LE(end + 10); left > 0; left -= 1) {
    const [name, extra, comment] = [28, 30, 32].map((field) => zip.readUInt16LE(at + field));
    const local = zip.readUInt32LE(at + 42);
    const from = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const packed = zip.subarray(from, from + zip.readUInt32LE(at + 20));
    files[zip.toString("utf8", at + 46, at + 46 + name)] = (zip.readUInt16LE(at + 10) ? inflateRawSync(packed) : packed).toString();
    at += 46 + name + extra + comment;
  }
  return { status: 200, files, bytes: zip.length, type: response.headers.get("content-type"), as: response.headers.get("content-disposition") };
}

const stamp = Date.now().toString(36);
let matrixRun;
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

  const keeping = pipeline("keeping");
  write(
    keeping,
    `name: Keeping
stages:
  - name: Makes
    steps:
      - name: Report
        in: ${FOLDER}
        run: |
          mkdir -p out/deep
          echo one > out/a.txt; echo दो > out/deep/दो.txt; echo log > made.log
          echo KEY=hidden > out/.env; echo KEY= > out/.env.example
          ln -sfn /etc/passwd out/passwd; ln -sfn / out/everything; ln -sfn a.txt out/same.txt
        keep: [out, "*.log"]
      - { name: Nothing, run: "true", keep: "nowhere/**" }
  - { name: Fails, in: ${FOLDER}, run: "echo why > why.txt; exit 1", keep: why.txt }
`,
  );
  const when = pipeline("when");
  write(
    when,
    `name: When
stages:
  - { name: At night, when: schedule, run: echo night }
  - { name: By hand, when: [manual, chat], run: echo hand }
finally:
  - { name: Cry, when: failed, run: echo cry }
  - { name: Cheer, when: passed, run: echo cheer }
  - { name: Cheer at night, when: "passed, schedule", run: echo cheer }
`,
  );
  const matrix = pipeline("matrix");
  write(`${FOLDER}/api/name.txt`, "the api\n");
  write(`${FOLDER}/web/name.txt`, "the web\n");
  write(
    matrix,
    `stages:
  - name: Each
    matrix: { PART: [api, web], LEVEL: [3.10] }
    in: ${FOLDER}/$PART
    run: |
      cat name.txt; echo "$PART at $LEVEL"; sleep 1
      echo made > made-$PART.txt
      test "$PART" != api
    keep: made-$PART.txt
  - { name: Never, run: echo never }
`,
  );
  const wrongs = { [pipeline("out")]: ["keep: ../../etc", /keep has to stay in the folder/], [pipeline("ended")]: ["when: failed", /under finally/], [pipeline("word")]: ["when: tuesday", /tuesday.*manual, schedule/] };
  for (const [path, [line]] of Object.entries(wrongs)) write(path, `stages:\n  - name: A\n    run: echo a\n    ${line}\n`);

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

  // --- Files kept with a run ---
  const keeps = await start(keeping);
  const [made1, fails] = (await until(() => runOf(keeps), isOver)).stages;
  const zip = await kept(keeps, "0-0");
  check(
    "A step's files are kept with its run, and downloaded as a zip",
    made1.steps[0].kept.files === 5 && zip.files["out/a.txt"] === "one\n" && zip.files["out/deep/दो.txt"] === "दो\n" && zip.files["made.log"] === "log\n" && zip.type === "application/zip" && /keeping-.*-Report-[\d-]+\.zip/.test(zip.as) && zip.bytes === made1.steps[0].kept.bytes,
    { kept: made1.steps[0].kept, zip },
  );
  check("No .env goes with them, nor anything a link leads to outside the room", Object.keys(zip.files).sort().join() === "made.log,out/.env.example,out/a.txt,out/deep/दो.txt,out/same.txt", Object.keys(zip.files));
  const none = await kept(keeps, "0-1");
  check("One that made nothing says so, and passes all the same", made1.steps[1].state === "succeeded" && /nothing to keep at nowhere/.test(made1.steps[1].kept.problem) && none.status === 409 && /nothing to keep/.test(none.detail), { step: made1.steps[1], none });
  check("One that fails keeps its files too", fails.state === "failed" && (await kept(keeps, "1-0")).files["why.txt"] === "why\n", fails);
  const strangers = [await kept(keeps, "0-0", {}), await kept(keeps, "0-..%2F0"), await kept("..%2F..", "0-0"), await kept(keeps, "7-0")].map((answer) => answer.status);
  check("Not to someone signed out, nor by a name that leads elsewhere", strangers.join() === "401,400,400,409", strangers);

  // --- Stages that run only when ---
  const states = (run) => run.stages.map((stage) => stage.state).join();
  const planned = await listed(when);
  check("When a stage runs is read with it", planned.stages[0].when.join() === "schedule" && planned.stages[2].when.join() === "failed", planned);
  const byHand = await until(async () => runOf(await start(when)), (run) => run.id, 5000).then((run) => until(() => runOf(run.id), isOver));
  check("Started by hand, the stage for the night is skipped, and it passes", states(byHand) === "skipped,succeeded,skipped,succeeded,skipped" && byHand.state === "succeeded", states(byHand));
  const runner = { authorization: `Bearer ${signServiceToken(SECRET, { aud: "runner", sub: ROOM, uid: "e2e-user", name: "E2E" })}`, "content-type": "application/json" };
  const nightly = await (await fetch(`${RUNNER}/rooms/${ROOM}/pipelines`, { method: "POST", headers: runner, body: JSON.stringify({ op: "start", path: when, trigger: "schedule" }) })).json();
  const night = await until(() => runOf(nightly.id), isOver);
  check("On its schedule it's the other way round", states(night) === "succeeded,skipped,skipped,succeeded,succeeded" && night.trigger === "schedule", states(night));
  write(when, `name: When it breaks\nstages:\n  - { name: Breaks, run: exit 1 }\nfinally:\n  - { name: Cry, when: failed, run: echo cry }\n  - { name: Cheer, when: passed, run: echo cheer }\n`);
  await listed(when, (one) => one.name === "When it breaks");
  const broke = await start(when);
  check("Under finally, one is for a run that failed", states(await until(() => runOf(broke), isOver)) === "failed,succeeded,skipped");
  for (const [path, [line, says]] of Object.entries(wrongs)) check(`“${line}” says what's wrong with it`, says.test((await listed(path, () => true))?.problem ?? ""), await listed(path, () => true));

  // --- The same command for each of a few things ---
  const plan = await listed(matrix);
  const names = ["PART api, LEVEL 3.10", "PART web, LEVEL 3.10"];
  check("A matrix is a step for each combination, before it's run too", JSON.stringify(plan?.stages[0].steps.map(({ name }) => name)) === JSON.stringify(names), plan);
  const each = await until(async () => runOf(matrixRun ??= await start(matrix)), isOver, 40_000);
  const [api, web] = each.stages[0].steps;
  const said = [(await logOf(each.id, "0-0")).text, (await logOf(each.id, "0-1")).text];
  check("Each has its values, and the folder named after them", said[0].startsWith("the api\napi at 3.10\n") && said[1].startsWith("the web\nweb at 3.10\n"), said);
  check("They run one after another, and one that fails doesn't stop the others", api.state === "failed" && web.state === "succeeded" && web.startedAt >= api.finishedAt && web.finishedAt - web.startedAt >= 1000, each);
  check("The run says which one it was, and what's next doesn't start", each.state === "failed" && each.message.startsWith("“PART api, LEVEL 3.10” failed") && each.stages[1].state === "skipped", each);
  check("Each keeps its own files", api.kept?.files === 1 && web.kept?.files === 1 && Object.keys((await kept(each.id, "0-1")).files).join() === "made-web.txt", { api: api.kept, web: web.kept });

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
