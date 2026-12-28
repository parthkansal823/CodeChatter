// Any language and any framework (contracts' how-to-run.ts, sandbox/image/cc-tool): a file with the room's own command, one with a #! line, one nothing
// knows (it says what to do), a language the image doesn't have (refused plainly with installs off, then fetched from conda-forge once and
// run), room.json's tools, the judge on a room's own command, and a dev server whose port nobody said.
// Real downloads (about 10 MB). It needs the current sandbox image, as cc-tool and pixi are in it.
//   node --env-file=../../.env test/any-language.e2e.mjs      (from apps/runner, with `pnpm dev` running)
import { signServiceToken } from "@codechatter/auth/service-token";
import { createFileAtPath, filesDocName, findByPath, setText, textOf, trash } from "@codechatter/workspace-model";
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
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  — ${String(detail).replace(/\s+/g, " ").slice(0, 160)}` : ""}`);
};
const token = () => `Bearer ${signServiceToken(SECRET, { aud: "runner", sub: ROOM, uid: "e2e-user", name: "E2E" })}`;

const doc = new Y.Doc();
const docName = filesDocName(ROOM);
const socket = new HocuspocusProviderWebsocket({ url: COLLAB, WebSocketPolyfill: WebSocket, maxAttempts: 3 });
const provider = new HocuspocusProvider({ websocketProvider: socket, name: docName, document: doc, token: () => signServiceToken(SECRET, { aud: "collab", sub: docName }) });
provider.attach();
await new Promise((resolve, reject) => {
  provider.on("synced", resolve);
  setTimeout(() => reject(new Error("collab sync timed out")), 15000);
});
const dir = `any-${Date.now().toString(36)}`;
const stateVector = () => Buffer.from(Y.encodeStateVector(doc)).toString("base64");

async function ndjson(res, onEvent) {
  let buffer = "";
  const decoder = new TextDecoder();
  for await (const chunk of res.body) {
    buffer += decoder.decode(chunk, { stream: true });
    let i;
    while ((i = buffer.indexOf("\n")) !== -1) {
      onEvent(JSON.parse(buffer.slice(0, i) || "{}"));
      buffer = buffer.slice(i + 1);
    }
  }
}
async function run(path) {
  const res = await fetch(`${RUNNER}/rooms/${ROOM}/runs`, {
    method: "POST",
    headers: { authorization: token(), "content-type": "application/json" },
    body: JSON.stringify({ path, stateVector: stateVector() }),
    signal: AbortSignal.timeout(180_000),
  });
  let output = "";
  let exit = null;
  let error = null;
  await ndjson(res, (event) => {
    if (event.type === "output") output += event.data.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "");
    if (event.type === "exit") exit = event.exit;
    if (event.type === "error") error = event.message;
  });
  return { output, exit, error };
}

const call = async (method, path, body) => {
  const res = await fetch(`${RUNNER}/rooms/${ROOM}/${path}`, { method, headers: { authorization: token(), "content-type": "application/json" }, ...(body && { body: JSON.stringify(body) }) });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const CONFIG = ".codechatter/room.json";
const configure = (config) => {
  const text = JSON.stringify(config, null, 2);
  const node = findByPath(doc, CONFIG);
  if (node) setText(textOf(doc, node.id), text);
  else createFileAtPath(doc, CONFIG, text, null);
};
const before = findByPath(doc, CONFIG);
const hadFolder = Boolean(findByPath(doc, ".codechatter"));
const kept = before ? textOf(doc, before.id).toString() : null;

try {
  configure({ run: { ".shout": "tr a-z A-Z < {file} && echo from {name}", ".twice": "read n; echo $((n * 2))" } });
  createFileAtPath(doc, `${dir}/it's here; $(id).shout`, "hello any language\n", null);
  const own = await run(`${dir}/it's here; $(id).shout`);
  record("runsWithTheRoomsOwnCommand", own.exit?.code === 0 && own.output.includes("HELLO ANY LANGUAGE") && own.output.includes(`from ${dir}/it's here; $(id)`), `${own.error ?? ""} ${own.output}`);

  createFileAtPath(doc, `${dir}/tool`, "#!/usr/bin/env -S python3 -u\nprint('shebang', 6 * 7)\n", null);
  const shebang = await run(`${dir}/tool`);
  record("runsByItsFirstLine", shebang.output.includes("shebang 42"), `${shebang.error ?? ""} ${shebang.output}`);

  createFileAtPath(doc, `${dir}/a.nobodyknows`, "?", null);
  const unknown = await run(`${dir}/a.nobodyknows`);
  record("saysHowToMakeItRun", /Add a command for "\.nobodyknows"/.test(unknown.error ?? ""), unknown.error);

  createFileAtPath(doc, `${dir}/a.twice`, "", null);
  const judged = await fetch(`${RUNNER}/rooms/${ROOM}/judge`, { method: "POST", headers: { authorization: token(), "content-type": "application/json" }, body: JSON.stringify({ path: `${dir}/a.twice`, stateVector: stateVector(), timeLimitMs: 2000, cases: [{ input: "21\n", expected: "42" }] }) });
  let done = null;
  await ndjson(judged, (event) => event.type === "done" && (done = event));
  record("testsAFileWithItsOwnCommand", done?.passed === 1, JSON.stringify(done));

  // Janet isn't in any image, and it's small. A room that has it already (an earlier run) gives it back first.
  createFileAtPath(doc, `${dir}/clean.sh`, 'rm -rf "$HOME/.cc-tools/envs/janet" "$HOME/.cc-tools/bin/janet" "$HOME/.cc-tools/ready/janet"; rm -f "$HOME/.cc-tools/manifests/pixi-global.toml"; echo clean\n', null);
  await run(`${dir}/clean.sh`);
  createFileAtPath(doc, `${dir}/a.janet`, '(print "janet " (* 6 7))\n', null);
  await call("DELETE", "sandbox/installs");
  const refused = await run(`${dir}/a.janet`);
  record("withInstallsOffItSaysWhy", refused.exit?.code === 127 && /owner can allow package installs/.test(refused.output), refused.output.slice(-300));

  await call("PUT", "sandbox/installs", { minutes: 5 });
  let t0 = Date.now();
  const fetched = await run(`${dir}/a.janet`);
  record("getsALanguageTheImageLacks", fetched.output.includes("janet 42"), `${Date.now() - t0}ms ${fetched.output.slice(-300)}`);
  await call("DELETE", "sandbox/installs");
  t0 = Date.now();
  const again = await run(`${dir}/a.janet`);
  record("keepsItForNextTime", again.output.includes("janet 42") && !/Getting/.test(again.output), `${Date.now() - t0}ms ${again.output.slice(-200)}`);

  // A framework nobody has heard of, with a tool, and no port said.
  const PORT = 4711;
  createFileAtPath(doc, `${dir}/app.sh`, `janet -v && exec python3 -m http.server ${PORT} --directory ${dir}\n`, null);
  configure({ tools: ["janet"], dev: `sh ${dir}/app.sh` });
  await sleep(1200);
  const ready = (await call("GET", "dev")).body;
  record("knowsItHasTheTools", ready?.needsInstall === false, JSON.stringify(ready));
  await call("POST", "dev", {});
  let dev = null;
  for (let i = 0; i < 30 && !dev?.listening; i++) {
    await sleep(1000);
    dev = (await call("GET", "dev")).body;
  }
  record("findsTheAppsPort", dev?.running && dev.port === PORT, JSON.stringify(dev));
  const page = await fetch(`${RUNNER}/rooms/${ROOM}/preview/${PORT}/tool`, { headers: { authorization: token() } });
  record("showsItInThePreview", (await page.text()).includes("shebang"), String(page.status));

  configure({ tools: ["not-a-real-tool-cc"], dev: "true" });
  await sleep(1200);
  const missing = (await call("GET", "dev")).body;
  record("saysToolsAreMissing", missing?.needsInstall === true, JSON.stringify(missing));
} finally {
  await call("DELETE", "dev").catch(() => {});
  await call("DELETE", "sandbox/installs").catch(() => {});
  const config = findByPath(doc, CONFIG);
  if (config && kept !== null) setText(textOf(doc, config.id), kept);
  else if (config) trash(doc, hadFolder ? config.id : findByPath(doc, ".codechatter").id);
  const folder = findByPath(doc, dir);
  if (folder) trash(doc, folder.id);
  await sleep(800);
  provider.destroy();
  socket.destroy();
}
const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} passed`);
process.exit(passed === results.length ? 0 : 1);
