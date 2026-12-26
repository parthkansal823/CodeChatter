// The Werk tool for real, in E2ETST: n8n's own agent in the sandbox, on the room's files, asking the room's model through the AI gateway.
// Looking changes nothing, changing reaches everyone's editor, its steps arrive as they happen, one works at a time, stopping stops it,
// and it leaves nothing behind. The model is a stand-in on Ollama's port (the API has to be set to Ollama, and Ollama not running), which
// says what to do and records what it was asked. Needs the current sandbox images. The files are removed.
//   node --env-file=../../.env test/werk.e2e.mjs        (from apps/runner, with the dev stack running)
import { setTimeout as sleep } from "node:timers/promises";

import { signServiceToken } from "@codechatter/auth/service-token";
import { createFileAtPath, filesDocName,  findByPath, textOf, trash } from "@codechatter/workspace-model";
import { HocuspocusProvider, HocuspocusProviderWebsocket } from "@hocuspocus/provider";
import WebSocket from "ws";
import * as Y from "yjs";

import { startWerkModel } from "./werk-model.mjs";

const ROOM = process.env.E2E_ROOM ?? "E2ETST"; // seeded for tests; never a room people use
const RUNNER = process.env.RUNNER_URL ?? "http://127.0.0.1:4200";
const COLLAB = process.env.COLLAB_INTERNAL_URL ?? "ws://127.0.0.1:4100";
const SECRET = process.env.SERVICE_SECRET;
if (!SECRET) throw new Error("SERVICE_SECRET missing (run with --env-file=../../.env)");

const results = [];
const check = (name, ok, detail = "") => {
  results.push(Boolean(ok));
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail && !ok ? `  — ${String(detail).replace(/\s+/g, " ").slice(0, 700)}` : ""}`);
};
const headers = () => ({ authorization: `Bearer ${signServiceToken(SECRET, { aud: "runner", sub: ROOM, uid: "e2e-user", name: "E2E" })}`, "content-type": "application/json" });
const dir = `werk-${Date.now().toString(36)}`;

/** What the model does for each task, by the word in capitals: the scripts it has Werk run, one after another, then what it says. */
const PLANS = {
  LOOKING: { steps: [["Read the note", `return { files: await fs.list("${dir}"), note: await fs.read("${dir}/note.txt"), found: await fs.search("papaya", "${dir}") };`]], say: "The note says papaya." },
  SNEAKING: { steps: [["Change the note anyway", `return await fs.write("${dir}/note.txt", "changed");`], ["Then with a command", `return await sh("echo changed > ${dir}/note.txt");`]], say: "I couldn't." },
  CHANGING: {
    steps: [
      ["Fix the note", `return await fs.edit("${dir}/note.txt", "papaya", "mango");`],
      ["Add a script and run it", `await fs.write("${dir}/new/hello.py", "print('from werk')\\n"); return await sh("python3 ${dir}/new/hello.py; id -u; env | grep -ciE 'SERVICE_SECRET|DATABASE_ADMIN'; pgrep -fc 'werk[.]mjs|bin/werk'; pgrep -fc 'sleep 6[1]'; stat -c %a ${dir}/new");`],
    ],
    say: "Done, in both files.",
  },
  WAITING: { steps: [["Wait", `return await sh("sleep 61");`]], say: "Waited." },
  REMEMBERING: { steps: [], say: "Noted." },
};
const { asked, close: closeModel } = await startWerkModel(PLANS);

const doc = new Y.Doc();
const socket = new HocuspocusProviderWebsocket({ url: COLLAB, WebSocketPolyfill: WebSocket, maxAttempts: 3 });
const provider = new HocuspocusProvider({ websocketProvider: socket, name: filesDocName(ROOM), document: doc, token: () => signServiceToken(SECRET, { aud: "collab", sub: filesDocName(ROOM) }) });
provider.attach();
await new Promise((resolve, reject) => {
  provider.on("synced", resolve);
  setTimeout(() => reject(new Error("collab sync timed out")), 15_000);
});
const contents = (path) => {
  const node = findByPath(doc, path);
  return node ? (textOf(doc, node.id)?.toString() ?? null) : null;
};
const until = async (test, ms = 10_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) if (await test()) return true;
  return false;
};

const ask = async (body, { signal, onEvent } = {}) => {
  const response = await fetch(`${RUNNER}/rooms/${ROOM}/werk`, { method: "POST", headers: headers(), body: JSON.stringify({ stateVector: Buffer.from(Y.encodeStateVector(doc)).toString("base64"), ...body }), signal: signal ?? AbortSignal.timeout(120_000) });
  if (!response.ok) return { status: response.status, events: [], ...(await response.json().catch(() => ({}))) };
  const events = [];
  let rest = "";
  for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
    const lines = (rest + chunk).split("\n");
    rest = lines.pop();
    for (const line of lines.filter(Boolean)) {
      const event = JSON.parse(line);
      if (event.type === "beat") continue;
      events.push(event);
      onEvent?.(event);
    }
  }
  return { status: 200, events, last: events.at(-1), steps: events.filter((event) => event.type === "step-done") };
};
const started = performance.now();

try {
  const outside = await fetch(`${RUNNER}/rooms/${ROOM}/werk`, { method: "POST", body: JSON.stringify({ task: "x" }) });
  check("onlyOurOwnServicesGetIn", outside.status === 401, outside.status);
  check("aTaskHasToSaySomething", (await ask({ task: "  " })).status === 400);

  const note = createFileAtPath(doc, `${dir}/note.txt`, "a papaya\n", null);
  const look = await ask({ task: "TASK LOOKING" });
  check("itReadsWhatWasJustTyped", look.last?.type === "done" && look.last.answer === "The note says papaya." && look.steps[0]?.ok, JSON.stringify(look));
  check("listingReadingAndSearching", ["read", "read", "search"].every((kind, index) => look.steps[0]?.actions[index]?.kind === kind && look.steps[0].actions[index].ok), JSON.stringify(look.steps));
  check("theModelSawTheFile", asked.at(-1).all.includes("a papaya"), asked.at(-1)?.all.slice(-600));
  check("aStepIsToldOfAsItStarts", look.events.findIndex((event) => event.type === "step" && event.title === "Read the note") < look.events.findIndex((event) => event.type === "step-done"), JSON.stringify(look.events));

  const sneak = await ask({ task: "TASK SNEAKING" });
  await sleep(1500);
  check("lookingCantChangeAFile", sneak.steps.length === 2 && sneak.steps.every((step) => !step.ok) && contents(`${dir}/note.txt`) === "a papaya\n", JSON.stringify(sneak.steps) + contents(`${dir}/note.txt`));

  const change = await ask({ task: "TASK CHANGING", mode: "change" });
  check("itSaysWhatItChanged", JSON.stringify(change.steps.map((step) => step.files)) === JSON.stringify([[{ path: `${dir}/note.txt`, how: "edited" }], [{ path: `${dir}/new/hello.py`, how: "written" }]]), JSON.stringify(change.steps));
  check("everyonesEditorHasTheChanges", await until(() => contents(`${dir}/note.txt`) === "a mango\n" && contents(`${dir}/new/hello.py`) === "print('from werk')\n"), `${contents(`${dir}/note.txt`)} ${contents(`${dir}/new/hello.py`)}`);
  check("theOpenFileIsTheSameFile", findByPath(doc, `${dir}/note.txt`)?.id === note);
  const [said, uid, secrets, running, , mode] = (change.steps[1]?.actions.find((action) => action.kind === "run")?.output ?? "").split("\n");
  check("itsCommandsRunInTheSandbox", said === "from werk" && Number(uid) >= 10_000 && secrets === "0", JSON.stringify(change.steps[1]));
  check("noWerkIsLeftFromBefore", Number(running) >= 1 && Number(running) <= 3, running);

  check("whatItMakesIsEveryonesToChange", mode === "2775", mode);

  // One at a time, and stopping it stops what it was running.
  const stop = new AbortController();
  let refused = null;
  const waiting = ask({ task: "TASK WAITING", mode: "change" }, { signal: stop.signal, onEvent: async (event) => {
    if (event.type !== "step") return;
    refused = await ask({ task: "TASK LOOKING" });
    stop.abort();
  } }).catch(() => "stopped");
  check("stoppingEndsIt", (await waiting) === "stopped");
  check("onlyOneWorksAtATime", refused?.last?.type === "error" && /already working/.test(refused.last.message), JSON.stringify(refused));
  let after = null;
  check("anotherCanStartSoonAfter", await until(async () => (after = await ask({ task: "TASK CHANGING", mode: "change" })).last?.type === "done", 20_000), JSON.stringify(after));
  check("andWhatItWasRunningIsGone", after?.steps[1]?.actions.find((action) => action.kind === "run")?.output?.split("\n")[4] === "0", JSON.stringify(after?.steps[1]));

  const remember = await ask({ task: "TASK REMEMBERING", earlier: [{ task: "What fruit?", answer: "It was a papaya." }] });
  check("itKnowsWhatWasSaidBefore", remember.last?.type === "done" && asked.at(-1).all.includes("It was a papaya."), JSON.stringify(remember.last));

  const failing = await ask({ task: "TASK FAILING" });
  check("aModelsRefusalIsSaid", failing.last?.type === "error" && /This model can't do that/.test(failing.last.message), JSON.stringify(failing.events));

  check("itLeavesNothingInTheRoom", !findByPath(doc, ".werk") && !findByPath(doc, ".loop"));
  check("theServersModelIsUsed", asked.every((call) => call.name === asked[0].name) && asked[0].name !== "default", asked[0]?.name);
} catch (error) {
  check("noUnexpectedError", false, error instanceof Error ? error.stack : String(error));
} finally {
  const folder = findByPath(doc, dir);
  if (folder) trash(doc, folder.id);
  await sleep(1000);
  provider.destroy();
  socket.destroy();
  closeModel();
}
console.log(`\n${results.filter(Boolean).length}/${results.length} passed (${Math.round((performance.now() - started) / 1000)}s)`);
process.exit(results.every(Boolean) ? 0 : 1);
