// The Android SDK in a room (android.ts, sandbox/image/android.py and gradle): nothing is downloaded before a person has accepted Google's licence, the
// licence is Google's own text, and only what was read can be accepted. It needs the internet and the current sandbox images; about a minute.
//   node --env-file=../../.env test/android.e2e.mjs      (from apps/runner, with `pnpm dev` running)
// With ANDROID_LICENCE=accepted, which says that you have read and accept the licence yourself (https://developer.android.com/studio/terms), it goes on:
// accepts it in the test room, builds the Android template, takes the app out and runs its tests. Real downloads, about 1.5 GB, and some fifteen minutes on one processor.
// Where the server keeps the template's build ready (ANDROID_LICENCE=accepted pnpm sandbox:warm android), it also checks that the room starts from it: a few minutes.
import { createHash } from "node:crypto";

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
const appAt = async (path) => {
  const answer = await fetch(`${RUNNER}/rooms/${ROOM}/sandbox/android/app?${new URLSearchParams({ path })}`, { headers: { authorization: token() } });
  const bytes = Buffer.from(await answer.arrayBuffer().catch(() => new ArrayBuffer(0)));
  return { status: answer.status, bytes, name: answer.headers.get("content-disposition") ?? "", type: answer.headers.get("content-type") ?? "" };
};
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
  for (const { path, content } of templateFiles("android")) write(path, content);
  await call("DELETE", "sandbox/installs");
  // As a room that has never had an Android project.
  await sh("rm -rf ~/.android-sdk ~/.android");

  const before = await call("GET", "sandbox/android");
  record("notAcceptedToBeginWith", before.status === 200 && before.body.accepted === false && before.body.parts.length === 0, JSON.stringify(before));
  // CI's rooms, and a server's usual size, are too small to build in. That's said first, as a licence alone wouldn't help.
  const small = Number((await sh("echo $(($(cat /sys/fs/cgroup/memory.max) >> 20))")).output.trim()) < 1400;
  const tooSmall = /has \d+ MB of memory, and building an Android app takes at least 1\.5 GB\.\s+Its owner can pick a larger size in the Ports tab/;
  const refused = await sh("gradle assembleDebug");
  record(small ? "aRoomTooSmallSaysSo" : "gradleSaysWhoCanAcceptItAndWhere", refused.code === 1 && (small ? tooSmall : /owner can read and accept it in the Ports panel, under Android SDK/).test(refused.output) && !/Traceback|Getting gradle/.test(refused.output), refused.output);
  const inside = await sh("cd app && gradle assembleDebug");
  record("fromAFolderInsideToo", inside.code === 1 && (small ? tooSmall : /accept its licence first/).test(inside.output), inside.output);
  const studio = await sh("mkdir -p /tmp/studio && cp -r . /tmp/studio/ && cd /tmp/studio && printf 'sdk.dir=C\\\\:\\\\\\\\Users\\\\\\\\me\\\\\\\\Sdk\\n' > local.properties && gradle assembleDebug; rm -rf /tmp/studio");
  if (!small) record("anSdkOnAnotherComputerIsExplained", studio.code !== null && /local\.properties says the Android SDK is in C:\\Users\\me\\Sdk/.test(studio.output), studio.output);

  // Taking an app out doesn't depend on who made it, so a stand-in for one will do here.
  const DEBUG = "app/build/outputs/apk/debug";
  const made = await sh(`mkdir -p ${DEBUG} && head -c 3000000 /dev/urandom > ${DEBUG}/app-debug.apk && ln -s /etc/hostname ${DEBUG}/link.apk
echo '{"applicationId":"com.example.split","elements":[{"outputFile":"app-debug.apk","versionName":"1.4"}]}' > ${DEBUG}/output-metadata.json && sha256sum ${DEBUG}/app-debug.apk`);
  const listed = await ours();
  record("anAppABuildMadeIsListed", listed.length === 1 && listed[0].path === `${dir}/${DEBUG}/app-debug.apk` && listed[0].bytes === 3_000_000 && listed[0].id === "com.example.split" && listed[0].version === "1.4", JSON.stringify(listed));
  const taken = await appAt(`${dir}/${DEBUG}/app-debug.apk`);
  record("andTakenOutWhole", taken.status === 200 && made.output.includes(createHash("sha256").update(taken.bytes).digest("hex")), `${taken.status}, ${taken.bytes.length} bytes, ${made.output}`);
  record("asAnAndroidApp", taken.type === "application/vnd.android.package-archive" && /filename="?app-debug-[\d-]+\.apk/.test(taken.name), `${taken.type} ${taken.name}`);
  const others = await Promise.all([`${dir}/${DEBUG}/link.apk`, "../etc/hostname.apk", `${dir}/app/build/../../app/build/outputs/apk/debug/app-debug.apk`, `/workspace/${dir}/${DEBUG}/app-debug.apk`].map(async (path) => (await appAt(path)).status));
  record("nothingElseCanBeAskedFor", others.every((status) => status === 409) && (await appAt(`${dir}/settings.gradle.kts`)).status === 400, others.join());
  await sh("rm -rf app/build");
  record("andNotOnceItsGone", (await appAt(`${dir}/${DEBUG}/app-debug.apk`)).status === 409 && (await ours()).length === 0);

  const off = await call("GET", "sandbox/android/licence");
  record("theLicenceNeedsInstallsOn", off.status === 409 && /package installs are off in this room\. Allow them first/.test(off.body.error), JSON.stringify(off));

  await call("PUT", "sandbox/installs", { minutes: 60 });
  const licence = await call("GET", "sandbox/android/licence");
  record("itIsGooglesOwnText", licence.status === 200 && /Android Software Development Kit License Agreement/.test(licence.body.text) && licence.body.text.length > 10_000 && /^[0-9a-f]{40}$/.test(licence.body.hash), JSON.stringify(licence).slice(0, 400));
  const wrong = await call("PUT", "sandbox/android/licence", { hash: "0".repeat(40) });
  record("onlyWhatWasReadCanBeAccepted", wrong.status === 409 && /changed the licence since you read it/.test(wrong.body.error), JSON.stringify(wrong));
  record("andOnlyAHash", (await call("PUT", "sandbox/android/licence", { hash: "yes" })).status === 400);
  record("nothingWasWritten", (await call("GET", "sandbox/android")).body.accepted === false && /^0\s*$/.test((await sh("ls ~/.android-sdk 2>/dev/null | wc -l")).output));

  if (ACCEPTED) {
    const accepted = await call("PUT", "sandbox/android/licence", { hash: licence.body.hash });
    record("accepted", accepted.status === 200 && accepted.body.accepted === true, JSON.stringify(accepted));
    const ready = Number((await sh("ls /usr/local/share/cc-warm/gradle/builds 2>/dev/null | wc -l")).output) > 0;
    const started = Date.now();
    const built = await sh("gradle --console=plain assembleDebug 2>&1 && ls -la app/build/outputs/apk/debug");
    record("theTemplateBuilds", built.code === 0 && built.output.includes("BUILD SUCCESSFUL") && built.output.includes("app-debug.apk"), built.output);
    console.log(`      (${Math.round((Date.now() - started) / 1000)} seconds, downloads and all${ready ? ", from what the server keeps ready" : ""})`);
    if (ready) {
      const held = await sh("[ -d ~/.gradle/caches/modules-2/files-2.1 ] && du -sm ~/.gradle/caches/modules-2/files-2.1 | cut -f1 || echo 0; readlink ~/.gradle/wrapper/dists/*/*/gradle-*[0-9]");
      const [megabytes, release] = held.output.trim().split(/\s+/);
      record("fromWhatTheServerKeepsReady", !built.output.includes("Getting gradle-") && (built.output.match(/FROM-CACHE/g) ?? []).length >= 10 && Number(megabytes) < 20 && release?.startsWith("/usr/local/share/cc-warm/gradle/dists/"), `${held.output}\n${built.output}`);
    }
    const [app] = await ours();
    const real = await appAt(app?.path ?? "none.apk");
    record("theAppCanBeTakenOut", app?.id === "com.example.split" && app.version === "1.0" && real.bytes.length === app.bytes && real.bytes.subarray(0, 2).toString() === "PK" && real.bytes.includes("AndroidManifest.xml"), `${JSON.stringify(app)} ${real.status} ${real.bytes.length}`);
    console.log(`      (${((app?.bytes ?? 0) / 2 ** 20).toFixed(1)} MB)`);
    const parts = (await call("GET", "sandbox/android")).body.parts;
    record("withThePartsItAskedFor", parts.some((part) => part.startsWith("platforms/android-37")) && parts.some((part) => part.startsWith("build-tools/")), parts);
    const tested = await sh("gradle --console=plain testDebugUnitTest 2>&1; grep -ho 'tests=\"[0-9]*\" skipped=\"0\" failures=\"0\"' app/build/test-results/testDebugUnitTest/*.xml");
    record("itsTestsPass", tested.code === 0 && /tests="3" skipped="0" failures="0"/.test(tested.output), tested.output);
    await call("DELETE", "sandbox/installs");
    const again = Date.now();
    const offline = await sh("sed -i 's/Split the bill/Share the bill/' app/src/main/java/com/example/split/MainActivity.kt; gradle --console=plain assembleDebug 2>&1");
    record("andAgainWithInstallsOff", offline.code === 0 && offline.output.includes("BUILD SUCCESSFUL"), offline.output);
    console.log(`      (${Math.round((Date.now() - again) / 1000)} seconds after a change)`);
  } else console.log("      (the licence isn't accepted here, so nothing is built: ANDROID_LICENCE=accepted does that, for whoever has read it)");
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
