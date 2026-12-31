// A program that makes a great many files at once, as `git clone` does: they all reach the room, and nobody else waits for it. The runner is one server for
// every room, so while it's busy with one room's files, no other room's terminal or Run gets an answer. In a disposable room, deleted at the end.
//   node --env-file=../../.env test/many-files.e2e.mjs        (from apps/runner, with the dev stack running)
import { signServiceToken } from "@codechatter/auth/service-token";
import { createFileAtPath, filesDocName, flatten, listTree } from "@codechatter/workspace-model";
import { HocuspocusProvider, HocuspocusProviderWebsocket } from "@hocuspocus/provider";
import WebSocket from "ws";
import * as Y from "yjs";

const APP = process.env.APP_URL ?? "http://localhost:8080";
const COLLAB = process.env.COLLAB_INTERNAL_URL ?? "ws://127.0.0.1:4100";
const RUNNER = process.env.RUNNER_URL ?? "http://127.0.0.1:4200";
const SECRET = process.env.SERVICE_SECRET;
if (!SECRET) throw new Error("SERVICE_SECRET missing (run with --env-file=../../.env)");
const MANY = 1500;

const results = [];
const record = (name, ok, detail = "") => {
  results.push(Boolean(ok));
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  — ${String(detail).replace(/\s+/g, " ").slice(0, 200)}` : ""}`);
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const signedIn = await fetch(`${APP}/api/auth/sign-in/email`, {
  method: "POST",
  headers: { origin: APP, "content-type": "application/json" },
  body: JSON.stringify({ email: "test1@codechatter.local", password: "codechatter123" }),
});
if (!signedIn.ok) throw new Error(`sign-in: ${signedIn.status}`);
const headers = { origin: APP, "content-type": "application/json", cookie: signedIn.headers.getSetCookie().map((cookie) => cookie.split(";")[0]).join("; ") };
let room = null;
let provider = null;
let socket = null;

/** The longest the runner kept someone else waiting, while `work` went on. */
async function longestWait(work) {
  let longest = 0;
  let done = false;
  const asking = (async () => {
    while (!done) {
      const from = performance.now();
      await fetch(`${RUNNER}/healthz`, { signal: AbortSignal.timeout(170_000) }).then((res) => res.arrayBuffer()).catch(() => {});
      longest = Math.max(longest, performance.now() - from);
      await sleep(20);
    }
  })();
  const from = performance.now();
  await work();
  const took = performance.now() - from;
  done = true;
  await asking;
  return { longest: Math.round(longest), took: Math.round(took) };
}

try {
  const made = await fetch(`${APP}/api/rooms`, { method: "POST", headers, body: JSON.stringify({ name: "Many files", description: "", templateId: "blank" }) });
  room = (await made.json()).id;
  record("a disposable room", made.status === 201, made.status);
  const token = () => `Bearer ${signServiceToken(SECRET, { aud: "runner", sub: room, uid: "e2e-user", name: "E2E" })}`;
  const doc = new Y.Doc();
  const name = filesDocName(room);
  socket = new HocuspocusProviderWebsocket({ url: COLLAB, WebSocketPolyfill: WebSocket, maxAttempts: 3 });
  provider = new HocuspocusProvider({ websocketProvider: socket, name, document: doc, token: () => signServiceToken(SECRET, { aud: "collab", sub: name }) });
  provider.attach();
  await new Promise((resolve, reject) => {
    provider.on("synced", resolve);
    setTimeout(() => reject(new Error("collab sync timed out")), 15_000);
  });
  const files = () => flatten(listTree(doc)).filter((node) => node.kind === "file" && node.path.startsWith("out/"));
  const run = async (path) => {
    const res = await fetch(`${RUNNER}/rooms/${room}/runs`, {
      method: "POST",
      headers: { authorization: token(), "content-type": "application/json" },
      body: JSON.stringify({ path, stateVector: Buffer.from(Y.encodeStateVector(doc)).toString("base64") }),
      signal: AbortSignal.timeout(170_000),
    });
    return await res.text();
  };
  const until = async (count) => {
    for (const end = Date.now() + 150_000; Date.now() < end && files().length !== count; ) await sleep(200);
  };

  createFileAtPath(doc, "make.py", `import os\nfor i in range(${MANY}):\n    folder = f"out/part{i % 40}/deep"\n    os.makedirs(folder, exist_ok=True)\n    open(f"{folder}/file{i}.txt", "w").write(str(i))\n`, null);
  createFileAtPath(doc, "clear.py", 'import shutil\nshutil.rmtree("out")\n', null);
  createFileAtPath(doc, "ready.py", "print('ready')\n", null);
  record("its sandbox starts", (await run("ready.py")).includes("ready"));

  const making = await longestWait(async () => {
    await run("make.py");
    await until(MANY);
  });
  record("every file it made is in the room, where it made it", files().length === MANY && files().every((node) => /^out\/part\d+\/deep\/file\d+\.txt$/.test(node.path)), `${files().length} files`);
  record("in less than half a minute", making.took < 30_000, `${making.took} ms`);
  record("and nobody else waited more than two seconds", making.longest < 2000, `${making.longest} ms`);

  const clearing = await longestWait(async () => {
    await run("clear.py");
    await until(0);
  });
  record("deleted there, they're gone from the room", files().length === 0, `${files().length} files left`);
  record("just as quickly", clearing.took < 30_000 && clearing.longest < 2000, `${clearing.took} ms, ${clearing.longest} ms the longest wait`);
} catch (error) {
  record("nothing unexpected happened", false, error instanceof Error ? error.stack : String(error));
} finally {
  provider?.destroy();
  socket?.destroy();
  if (room) record("the room is deleted", (await fetch(`${APP}/api/rooms/${room}`, { method: "DELETE", headers: { origin: headers.origin, cookie: headers.cookie } })).status === 204);
}
console.log(`\n${results.filter(Boolean).length}/${results.length} passed`);
process.exit(results.every(Boolean) ? 0 : 1);
