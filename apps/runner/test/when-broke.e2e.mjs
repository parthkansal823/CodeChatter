/**
 * "When did it break?" on the real runner and Docker (dev stack running), with edits made here rather than read from a room: the break found
 * across people, binary files and folders; packages from the room's volume there for every version, without the room's volume changing; nothing
 * left between versions, no network; a file as Run has it and one of its tests as Run tests does; and the container gone, also when whoever
 * asked leaves. Uses E2ETST's volume, and tidies it.
 * From apps/runner: node --env-file=../../.env test/when-broke.e2e.mjs
 */
import { signServiceToken } from "@codechatter/auth/service-token";
import { createFileAtPath, findByPath, setFileText } from "@codechatter/workspace-model";
import Docker from "dockerode";
import * as Y from "yjs";

const ROOM = "E2ETST";
const RUNNER = process.env.RUNNER_URL ?? "http://127.0.0.1:4200";
const SECRET = process.env.SERVICE_SECRET;
if (!SECRET) throw new Error("SERVICE_SECRET missing (run with --env-file=../../.env)");
const VOLUME = `cc-${process.env.SANDBOX_NAMESPACE ?? "dev"}-ws-${ROOM.toLowerCase()}`;
const docker = new Docker();
const results = [];
const check = (name, ok, detail = "") => {
  results.push(Boolean(ok));
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || !detail ? "" : `  — ${String(detail).slice(0, 500)}`}`);
};
const boxes = async () => (await docker.listContainers({ all: true })).filter((one) => one.Names.some((name) => name.includes(`-judge-${ROOM.toLowerCase()}-`)));
/** A shell command on the room's volume, where the sandbox has it: a volume this is the first to use then gets the folder's owner from the image, as it does from the sandbox. */
async function volume(script) {
  let out = "";
  const { PassThrough } = await import("node:stream");
  const stream = new PassThrough().on("data", (chunk) => (out += chunk));
  await docker.run(process.env.SANDBOX_IMAGE ?? "codechatter-sandbox:dev", ["-c", script], stream, { Entrypoint: ["sh"], WorkingDir: "/workspace", HostConfig: { AutoRemove: true, NetworkMode: "none", Mounts: [{ Type: "volume", Source: VOLUME, Target: "/workspace" }] } });
  return out.trim();
}

const HOUR = 3_600_000;
const dir = `e2e-broke-${Date.now().toString(36)}`;
const doc = new Y.Doc();
const edits = [];
doc.on("update", (update) => edits.push({ seq: edits.length + 1, at: edits.length * HOUR, userId: edits.length % 2 ? "bo" : "asha", update: Buffer.from(update).toString("base64") }));
const write = (path, text) => {
  const node = findByPath(doc, `${dir}/${path}`);
  doc.transact(() => (node ? setFileText(doc, node.id, text) : createFileAtPath(doc, `${dir}/${path}`, text, null)));
};
async function ask(command, options = {}) {
  const response = await fetch(`${RUNNER}/rooms/${ROOM}/when-broke`, {
    method: "POST",
    headers: { authorization: `Bearer ${signServiceToken(SECRET, { aud: "runner", sub: ROOM, uid: "e2e", name: "E2E" })}`, "content-type": "application/json" },
    body: JSON.stringify({ command, timeoutSeconds: 20, base: null, baseAt: null, edits, names: { asha: "Asha", bo: "Bo" }, ...options }),
    signal: options.signal ?? AbortSignal.timeout(100_000),
  });
  if (options.unread) return response;
  return (await response.text()).split("\n").filter(Boolean).map((line) => JSON.parse(line));
}

try {
  await volume(`mkdir -p ${dir}/node_modules/dep && echo 'module.exports = 41' > ${dir}/node_modules/dep/index.js && chown -R 10001:10000 ${dir}`);
  write("README.md", "Nothing yet\n");
  write("main.js", "console.log(require('dep') + 1)\n");
  for (let i = 0; i < 6; i++) write("notes.txt", `${i}\n`);
  write("lib/extra.js", "module.exports = 1\n");
  const breaks = edits.length;
  write("main.js", "console.log(require('dep') + 2)\n");
  for (let i = 6; i < 12; i++) write("notes.txt", `${i}\n`);

  // Fails too if a version finds what the one before it left, its process, the network, or the package changed.
  const command = `cd ${dir} && test ! -e left && touch left && (sleep 300 & true) && ! timeout 2 sh -c 'cat < /dev/tcp/1.1.1.1/53' 2>/dev/null && test "$(node main.js)" = 42`;
  const said = await ask(command);
  const end = said.at(-1);
  check("the edit that broke it is found, among twenty", end.type === "found" && end.bad.from === breaks * HOUR && end.good.to === (breaks - 1) * HOUR, JSON.stringify(said));
  check("with whose it was", end.bad?.by?.name === (breaks % 2 ? "Bo" : "Asha"), JSON.stringify(end.bad));
  check("and only what it changed", end.changes?.length === 1 && end.changes[0].path === `${dir}/main.js` && end.changes[0].after.text.includes("+ 2"), JSON.stringify(end.changes));
  check("a few versions were run, not all of them", said.filter((event) => event.type === "tried").length <= 11, said.length);
  check("the container is gone", (await boxes()).length === 0);

  const spoiled = await ask(`echo spoiled > ${dir}/node_modules/dep/index.js; true`);
  check("a command that succeeds now is said to work", spoiled.at(-1).reason === "works-now", JSON.stringify(spoiled));
  check("the room's own packages can't be changed from there", (await volume(`cat ${dir}/node_modules/dep/index.js; ls ${dir}`)) .replace(/\s+/g, " ") === "module.exports = 41 node_modules", await volume(`cat ${dir}/node_modules/dep/index.js; ls ${dir}`));

  // A file, with no command from anyone. Another history, so what's above doesn't count: the file comes second, and breaks at the fifth edit.
  const before = edits.length;
  write("notes.txt", "before sum.py\n");
  for (const sum of ["a + b", "b + a", "int(a) + int(b)", "a - b", "b - a"]) write("sum.py", `a, b = map(int, input().split())\nprint(${sum})\n`);
  write("crash.py", "print('fine')\n");
  write("crash.py", "print('fine')\nraise SystemExit('not fine')\n");
  const about = (file, options) => ask(undefined, { file: { path: `${dir}/${file}`, ...options }, edits });
  const test = { input: "5 3\n", expected: "8\n", timeLimitMs: 5000 };
  const [judged, run, unknown] = [await about("sum.py", { test }), await about("crash.py"), await about("notes.txt")];
  check("one of a file's tests finds the edit that changed its answer", judged.at(-1).type === "found" && judged.at(-1).bad.from === (before + 4) * HOUR, JSON.stringify(judged));
  check("and shows what it printed instead", judged.at(-1).output?.trim() === "2", JSON.stringify(judged.at(-1)).slice(0, 400));
  check("a file that ends with an error when it's run is found too", run.at(-1).type === "found" && run.at(-1).changes[0].after.text.includes("not fine"), JSON.stringify(run));
  check("a file nobody knows how to run says so, and starts nothing", unknown.length === 1 && unknown[0].type === "error" && unknown[0].message.includes("Give a command"), JSON.stringify(unknown));
  const passes = await about("sum.py", { test: { ...test, expected: "-2\n" } });
  check("a test that passes now is said to work", passes.at(-1).reason === "works-now", JSON.stringify(passes));
  const never = await about("sum.py", { test: { ...test, expected: "never this\n" } });
  check("a test that never passed isn't blamed on whoever made the file", never.at(-1).reason === "always-failed", JSON.stringify(never));
  const both = await fetch(`${RUNNER}/rooms/${ROOM}/when-broke`, { method: "POST", headers: { authorization: `Bearer ${signServiceToken(SECRET, { aud: "runner", sub: ROOM, uid: "e2e", name: "E2E" })}`, "content-type": "application/json" }, body: JSON.stringify({ command: "true", file: { path: "a.py" }, timeoutSeconds: 20, base: null, baseAt: null, edits: [], names: {} }) });
  check("a command and a file at once are refused", both.status === 400, both.status);

  const leaving = new AbortController();
  const response = await ask("sleep 15; false", { signal: leaving.signal, unread: true });
  const reader = response.body.getReader();
  for (let text = ""; !text.includes("trying"); ) text += new TextDecoder().decode((await reader.read()).value);
  check("a search has its container", (await boxes()).length === 1);
  leaving.abort();
  let left = 1;
  for (let i = 0; i < 20 && left; i++) {
    await new Promise((resolve) => setTimeout(resolve, 300));
    left = (await boxes()).length;
  }
  check("which goes at once when whoever asked leaves", left === 0);
  const strangers = await fetch(`${RUNNER}/rooms/${ROOM}/when-broke`, { method: "POST", body: "{}" });
  check("nobody else may ask the runner", strangers.status === 401, strangers.status);
} finally {
  await volume(`rm -rf ${dir}`);
}
console.log(`\n${results.filter(Boolean).length}/${results.length} passed`);
process.exit(results.every(Boolean) ? 0 : 1);
