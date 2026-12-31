// The Flutter template in a room: the whole SDK, the folders Flutter makes, its tests and checks, its web version changing as the code does, and that an app for a
// phone waits for the licence of Google's Android SDK. Really downloaded, so it takes the internet, the current sandbox images, and a room of 1.5 GB or more
// (in a smaller one it checks that flutter says so); some ten minutes, or three where the server keeps the SDK ready (pnpm sandbox:warm flutter).
//   node --env-file=../../.env test/flutter.e2e.mjs      (from apps/runner, with `pnpm dev` running)
// With ANDROID_LICENCE=accepted, which says that you have read and accept the licence yourself (https://developer.android.com/studio/terms), it goes on:
// accepts it in the test room and builds the app, twice. Some 3 GB more, and ten minutes.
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
const seconds = (since) => Math.round((Date.now() - since) / 1000);

const doc = new Y.Doc();
const docName = filesDocName(ROOM);
const socket = new HocuspocusProviderWebsocket({ url: COLLAB, WebSocketPolyfill: WebSocket }); // however often: a build is long enough for collab to restart
const provider = new HocuspocusProvider({ websocketProvider: socket, name: docName, document: doc, token: () => signServiceToken(SECRET, { aud: "collab", sub: docName }) });
provider.attach();
await new Promise((resolve, reject) => {
  provider.on("synced", resolve);
  setTimeout(() => reject(new Error("collab sync timed out")), 15000);
});
const dir = `flutter-${Date.now().toString(36)}`;
const write = (path, text) => createFileAtPath(doc, `${dir}/${path}`, text, null);
const has = (path) => Boolean(findByPath(doc, `${dir}/${path}`));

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

const files = templateFiles("flutter");
const room = JSON.parse(files.find(({ path }) => path === ".codechatter/room.json").content);
const CLEAN = "rm -rf ~/.flutter-sdk ~/.pub-cache ~/.dart-tool ~/.dartServer ~/.config/flutter ~/.flutter ~/.android-sdk ~/.android ~/.local/bin/dart; [ -z \"$(ls ~/.gradle/caches 2>/dev/null)\" ] || { chmod -R u+w ~/.gradle; rm -rf ~/.gradle; }";
try {
  for (const { path, content } of files) write(path, content);
  await sh(CLEAN);
  const megabytes = Number((await sh("echo $(($(cat /sys/fs/cgroup/memory.max) >> 20))")).output.trim());
  if (megabytes < 1400) {
    const said = await sh("flutter run -d web-server 2>&1");
    record("aRoomTooSmallSaysSo", said.code === 1 && /has \d+ MB of memory, and running, testing or building a Flutter app takes at least 1\.5 GB/.test(said.output) && !/Traceback|Getting/.test(said.output), said.output);
    console.log(`      (${megabytes} MB here: the rest takes a room of 1.5 GB)`);
  } else {
    const kept = /\d/.test((await sh("ls /usr/local/share/cc-warm/flutter 2>/dev/null")).output);
    if (!kept) {
      const off = await sh("flutter --version 2>&1");
      record("withInstallsOffItSaysSo", off.code === 1 && /installs/i.test(off.output) && !/Traceback/.test(off.output), off.output);
    }
    await call("PUT", "sandbox/installs", { minutes: 60 });
    let started = Date.now();
    const got = await sh("flutter --version 2>&1");
    record("theWholeSdk", got.code === 0 && /Flutter \d+\.\d+\.\d+ • channel stable/.test(got.output) && (kept ? /Copying Flutter/ : /Getting Flutter/).test(got.output), got.output);
    console.log(`      (${seconds(started)} seconds, ${kept ? "copied from what the server keeps ready" : "downloaded"})`);
    started = Date.now();
    const installed = await sh(`${room.install} 2>&1; test -e ${room.installed}`);
    record("itsFoldersAreMade", installed.code === 0, installed.output);
    console.log(`      (${seconds(started)} seconds)`);
    for (let waited = 0; waited < 40 && !(has("android/settings.gradle.kts") && has("ios/Runner/Info.plist") && has("web/index.html")); waited++) await new Promise((r) => setTimeout(r, 500));
    record("andAreTheRoomsToo", has("android/settings.gradle.kts") && has("ios/Runner/Info.plist") && has("web/index.html"));
    const own = await sh(`cat lib/main.dart README.md .gitignore pubspec.yaml`);
    record("andTheTemplatesOwnFilesStay", ["lib/main.dart", "README.md", ".gitignore", "pubspec.yaml"].every((path) => own.output.replaceAll("\r", "").includes(files.find((file) => file.path === path).content.trim())), own.output);
    const checked = await sh("flutter test 2>&1; dart format --set-exit-if-changed lib test 2>&1 && flutter analyze 2>&1");
    record("itsTestsAndChecks", checked.code === 0 && /\+7: All tests passed/.test(checked.output) && /No issues found/.test(checked.output) && /0 changed/.test(checked.output), checked.output);
    const shared = [".dart_tool", ".flutter-plugins-dependencies", "build"].filter(has);
    record("whatFlutterNotesStaysInTheSandbox", shared.length === 0, shared);

    // Its web version as the dev server runs it, with nobody there to press r. No page is open, so it says that it made the change ready (the browser's suite looks at a page).
    await call("DELETE", "sandbox/installs");
    started = Date.now();
    const ran = await sh([
      `${room.dev} > /tmp/flutter-run.log 2>&1 &`,
      // With Node: the base image has no curl.
      "asked() { node -e 'fetch(\"http://127.0.0.1:8080/\" + (process.argv[1] ?? \"\"), { signal: AbortSignal.timeout(5000) }).then(async (r) => (r.ok ? console.log(await r.text()) : process.exit(1)), () => process.exit(1))' $1; }",
      "for i in $(seq 120); do asked main.dart.js > /dev/null && break; sleep 1; done",
      'echo "up: $(asked | grep -c flutter_bootstrap)"',
      "grep -c 'Drink a glass' lib/main.dart",
      "sleep 2; sed -i \"s/'Drink a glass'/'Have a glass'/\" lib/main.dart",
      "for i in $(seq 120); do grep -qE 'Recompile complete|Reloaded application' /tmp/flutter-run.log && break; sleep 0.5; done",
      "tail -5 /tmp/flutter-run.log; echo; kill %1; wait %1 2>/dev/null; sleep 1; echo \"left: $(pgrep -fc 'web-port 8080')\"",
    ].join("\n"));
    record("theWebVersionAnswersWithInstallsOff", /up: [1-9]/.test(ran.output), ran.output);
    record("andIsToldWhenTheCodeChanges", /Recompile complete|Reloaded application/.test(ran.output), ran.output);
    record("andLeavesNothingRunning", /left: 0/.test(ran.output), ran.output);
    console.log(`      (${seconds(started)} seconds)`);

    const phone = "flutter build apk --target-platform android-arm64";
    const first = await sh(`${phone} 2>&1`);
    record("anAppWaitsForTheSdksLicence", first.code === 1 && /owner can read and accept it in the Ports panel, under Android SDK/.test(first.output) && !/Traceback/.test(first.output), first.output);
    if (ACCEPTED) {
      await call("PUT", "sandbox/installs", { minutes: 60 });
      const licence = await call("GET", "sandbox/android/licence");
      await call("PUT", "sandbox/android/licence", { hash: licence.body.hash });
      started = Date.now();
      const built = await sh(`${phone} 2>&1`);
      record("aPhonesAppIsBuilt", built.code === 0 && /Built build\/app\/outputs\/flutter-apk\/app-release\.apk/.test(built.output), built.output);
      console.log(`      (${seconds(started)} seconds, downloads and all)`);
      const apps = (await call("GET", "sandbox/android")).body.apps.filter((app) => app.path.startsWith(`${dir}/`));
      const app = apps[0];
      const bytes = app ? Buffer.from(await (await fetch(`${RUNNER}/rooms/${ROOM}/sandbox/android/app?${new URLSearchParams({ path: app.path })}`, { headers: { authorization: token() } })).arrayBuffer()) : Buffer.alloc(0);
      record("itCanBeTakenOutOnce", apps.length === 1 && app.id === "com.example.water" && app.version === "1.0.0" && bytes.length === app.bytes && bytes.subarray(0, 2).toString() === "PK", JSON.stringify(apps));
      console.log(`      (${((app?.bytes ?? 0) / 2 ** 20).toFixed(1)} MB)`);
      await call("DELETE", "sandbox/installs");
      started = Date.now();
      const again = await sh(`sed -i "s/'Have a glass'/'Take a glass'/" lib/main.dart; ${phone} 2>&1`);
      record("andAgainAfterAChangeWithInstallsOff", again.code === 0 && /Built build/.test(again.output), again.output);
      console.log(`      (${seconds(started)} seconds after a change)`);
    } else console.log("      (no app is built here: that takes ANDROID_LICENCE=accepted, for whoever has read the licence)");
  }
} finally {
  await call("DELETE", "sandbox/installs").catch(() => {});
  if (!process.env.KEEP) await sh(CLEAN).catch(() => {});
  const folder = findByPath(doc, dir);
  if (folder) trash(doc, folder.id);
  await new Promise((resolve) => setTimeout(resolve, 1000));
  socket.destroy();
}
const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} passed`);
process.exit(passed === results.length ? 0 : 1);
