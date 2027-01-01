// The React Native template in a room: its packages, tests and types, the android folder Expo makes, and that building an app waits for the licence of Google's
// SDK. Real packages from npm, and the current sandbox images; a few minutes. (Its web version is in apps/web/test/templates.e2e.mjs.)
//   node --env-file=../../.env test/react-native.e2e.mjs      (from apps/runner, with `pnpm dev` running)
// With ANDROID_LICENCE=accepted, which says that you have read and accept the licence yourself (https://developer.android.com/studio/terms), it goes on:
// accepts it in the test room and builds the app, twice. Some 3 GB of downloads, twenty minutes, and a room of 2 GB or more.
import { signServiceToken } from "@codechatter/auth/service-token";
import { createFileAtPath, filesDocName, findByPath, templateFiles, trash } from "@codechatter/workspace-model";
import { HocuspocusProvider, HocuspocusProviderWebsocket } from "@hocuspocus/provider";
import WebSocket from "ws";
import * as Y from "yjs";

const ROOM = process.env.E2E_ROOM ?? "E2ETST"; // seeded for tests; never a room people use
const RUNNER = process.env.RUNNER_URL ?? "http://127.0.0.1:4200";
const COLLAB = process.env.COLLAB_INTERNAL_URL ?? "ws://127.0.0.1:4100";
const SECRET = process.env.SERVICE_SECRET;
if (!SECRET) throw new Error("SERVICE_SECRET missing (run with --env-file=../../.env)");
const ACCEPTED = process.env.ANDROID_LICENCE === "accepted";

const results = [];
const record = (name, ok, detail = "") => {
  results.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  — ${String(detail).replace(/\s+/g, " ").slice(-900)}`}`);
};
const token = () => `Bearer ${signServiceToken(SECRET, { aud: "runner", sub: ROOM, uid: "e2e-user", name: "E2E" })}`;
const call = async (method, path, body) => {
  const answer = await fetch(`${RUNNER}/rooms/${ROOM}/${path}`, { method, headers: { authorization: token(), "content-type": "application/json" }, ...(body && { body: JSON.stringify(body) }) });
  return { status: answer.status, body: await answer.json().catch(() => null) };
};

/** One of the apps builds made, as it's sent. */
const appAt = async (path) => Buffer.from(await (await fetch(`${RUNNER}/rooms/${ROOM}/sandbox/android/app?${new URLSearchParams({ path })}`, { headers: { authorization: token() } })).arrayBuffer());
const ours = async () => (await call("GET", "sandbox/android")).body.apps.filter((app) => app.path.startsWith(`${dir}/`));

const doc = new Y.Doc();
const docName = filesDocName(ROOM);
const socket = new HocuspocusProviderWebsocket({ url: COLLAB, WebSocketPolyfill: WebSocket }); // however often: a build is long enough for collab to restart
const provider = new HocuspocusProvider({ websocketProvider: socket, name: docName, document: doc, token: () => signServiceToken(SECRET, { aud: "collab", sub: docName }) });
provider.attach();
await new Promise((resolve, reject) => {
  provider.on("synced", resolve);
  setTimeout(() => reject(new Error("collab sync timed out")), 15000);
});
const dir = `android-${Date.now().toString(36)}`;
const write = (path, text) => createFileAtPath(doc, `${dir}/${path}`, text, null);

/** A shell script in the project's folder, run as the Run button would. */
let scripts = 0;
async function sh(script) {
  const path = `script${(scripts += 1)}.sh`;
  write(path, `cd /workspace/${dir}\n${script}\n`);
  const res = await fetch(`${RUNNER}/rooms/${ROOM}/runs`, {
    method: "POST",
    headers: { authorization: token(), "content-type": "application/json" },
    body: JSON.stringify({ path: `${dir}/${path}`, stateVector: Buffer.from(Y.encodeStateVector(doc)).toString("base64") }),
  });
  let output = "";
  let code = null;
  for (const line of (await res.text()).split("\n").filter(Boolean)) {
    const event = JSON.parse(line);
    if (event.type === "output") output += event.data.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "");
    if (event.type === "exit") code = event.exit?.code ?? null;
    if (event.type === "error") output += event.message;
  }
  return { output, code };
}

try {
  for (const { path, content } of templateFiles("expo")) write(path, content);
  await sh("rm -rf ~/.android-sdk ~/.android");
  await call("PUT", "sandbox/installs", { minutes: 60 });
  const installed = await sh("npm install --no-audit --no-fund 2>&1 && npm test 2>&1 && npm run typecheck 2>&1");
  record("itsPackagesTestsAndTypes", installed.code === 0 && /pass 4\b/.test(installed.output), installed.output);

  const first = await sh("npm run apk 2>&1");
  const [megabytes] = (await sh("echo $(($(cat /sys/fs/cgroup/memory.max) >> 20))")).output.trim().split(/\s+/).map(Number);
  const small = megabytes < 1900; // CI's rooms, and a server's usual size
  const says = small ? /building a React Native app takes at least 2 GB/ : /owner can read and accept it in the Ports panel, under Android SDK/;
  record(small ? "aRoomTooSmallSaysSo" : "anAppWaitsForTheSdksLicence", first.code === 1 && says.test(first.output) && !/Traceback/.test(first.output), `${megabytes} MB: ${first.output}`);
  // The room's panels go by this file: with it here, they offer the licence.
  for (let waited = 0; waited < 20 && !findByPath(doc, `${dir}/android/build.gradle`); waited++) await new Promise((r) => setTimeout(r, 500));
  record("theAndroidFolderIsTheRoomsToo", Boolean(findByPath(doc, `${dir}/android/build.gradle`)) && !findByPath(doc, `${dir}/node_modules`));

  if (ACCEPTED && !small) {
    const licence = await call("GET", "sandbox/android/licence");
    await call("PUT", "sandbox/android/licence", { hash: licence.body.hash });
    const started = Date.now();
    const built = await sh("npm run apk 2>&1");
    record("aPhonesAppIsBuilt", built.code === 0 && built.output.includes("BUILD SUCCESSFUL"), built.output);
    record("withTheJavaItAsksFor", /React Native builds with Java 17/.test(built.output) || /17/.test((await sh("grep JAVA_VERSION= ~/.cc-tools/envs/openjdk/lib/jvm/release")).output), built.output.slice(0, 900));
    // How much Gradle had to do, and what it did again: the time alone says as much about the computer.
    const work = (output) => /\d+ actionable tasks?: [^\n]*/.exec(output)?.[0] ?? "";
    console.log(`      (${Math.round((Date.now() - started) / 1000)} seconds, downloads and all; ${work(built.output)})`);
    const [app] = await ours();
    const bytes = await appAt(app?.path ?? "none.apk");
    record("itCanBeTakenOut", app?.id === "com.example.packing" && app.version === "1.0.0" && !/unsigned/.test(app.path) && bytes.length === app.bytes && bytes.subarray(0, 2).toString() === "PK", JSON.stringify(app));
    console.log(`      (${((app?.bytes ?? 0) / 2 ** 20).toFixed(1)} MB)`);
    const kept = await sh("ls -d android/app/.cxx android/app/build");
    const shared = ["android/app/.cxx", "android/app/build", "android/.gradle", ".expo"].filter((path) => findByPath(doc, `${dir}/${path}`));
    record("whatTheBuildMadeStaysInTheSandbox", kept.output.includes(".cxx") && shared.length === 0, `${kept.output} ${shared}`);

    await call("DELETE", "sandbox/installs");
    const again = Date.now();
    const offline = await sh(`sed -i 's/Something to pack/Anything to pack/' App.tsx; npm run apk 2>&1; unzip -p android/app/build/outputs/apk/release/app-release.apk assets/index.android.bundle | grep -aoE '(Some|Any)thing to pack'`);
    record("andAgainAfterAChangeWithInstallsOff", offline.output.includes("BUILD SUCCESSFUL") && offline.output.includes("Anything to pack") && !offline.output.includes("Something to pack"), offline.output);
    const done = [...offline.output.matchAll(/^> Task (\S+)$/gm)].map(([, task]) => task);
    console.log(`      (${Math.round((Date.now() - again) / 1000)} seconds after a change; ${work(offline.output)}${done.length ? `: ${done.slice(0, 30).join(" ")}` : ""})`);
  } else console.log("      (no app is built here: that takes a room of 2 GB, and ANDROID_LICENCE=accepted, for whoever has read the licence)");
} finally {
  await call("DELETE", "sandbox/installs").catch(() => {});
  if (!process.env.KEEP) await sh("rm -rf ~/.android-sdk ~/.android; [ -z \"$(ls ~/.gradle/caches 2>/dev/null)\" ] || { chmod -R u+w ~/.gradle; rm -rf ~/.gradle; }").catch(() => {});
  const folder = findByPath(doc, dir);
  if (folder) trash(doc, folder.id);
  await new Promise((resolve) => setTimeout(resolve, 1000));
  socket.destroy();
}
const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} passed`);
process.exit(passed === results.length ? 0 : 1);
