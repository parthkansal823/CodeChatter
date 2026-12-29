// The room's own gradle command (sandbox/image/gradle) and the package proxy's door to Gradle's releases (sandbox/agent/src/gradle.ts): a Kotlin
// project built, tested and run in a sandbox with a room's memory, with the version its wrapper names; ./gradlew afterwards; what a room still
// can't reach; and what it says with installs off. Real downloads (about 250 MB), so it needs the internet, and the current sandbox images.
//   node --env-file=../../.env test/gradle.e2e.mjs      (from apps/runner, with `pnpm dev` running)
import { spawnSync } from "node:child_process";

import { signServiceToken } from "@codechatter/auth/service-token";
import { createFileAtPath, filesDocName, findByPath, trash } from "@codechatter/workspace-model";
import { HocuspocusProvider, HocuspocusProviderWebsocket } from "@hocuspocus/provider";
import WebSocket from "ws";
import * as Y from "yjs";

const ROOM = process.env.E2E_ROOM ?? "E2ETST"; // seeded for tests; never a room people use
const RUNNER = process.env.RUNNER_URL ?? "http://127.0.0.1:4200";
const COLLAB = process.env.COLLAB_INTERNAL_URL ?? "ws://127.0.0.1:4100";
const SECRET = process.env.SERVICE_SECRET;
if (!SECRET) throw new Error("SERVICE_SECRET missing (run with --env-file=../../.env)");
const VERSION = "9.8.2"; // Not one that a template uses: a server that keeps those ready has their Gradle already.
const PROJECT = {
  "settings.gradle.kts": 'rootProject.name = "hello"\n',
  "build.gradle.kts": 'plugins {\n    kotlin("jvm") version "2.3.0"\n    application\n}\nrepositories { mavenCentral() }\ndependencies { testImplementation(kotlin("test")) }\napplication { mainClass = "MainKt" }\ntasks.test { useJUnitPlatform() }\n',
  // As Android Studio writes it: a build that takes two gigabytes, unless the room says otherwise.
  "gradle.properties": "org.gradle.jvmargs=-Xmx2048m\n",
  "gradle/wrapper/gradle-wrapper.properties": `distributionBase=GRADLE_USER_HOME\ndistributionPath=wrapper/dists\ndistributionUrl=https\\://services.gradle.org/distributions/gradle-${VERSION}-bin.zip\nzipStoreBase=GRADLE_USER_HOME\nzipStorePath=wrapper/dists\n`,
  "src/main/kotlin/Main.kt": 'fun greeting(name: String) = "Hello, $name, from Gradle"\n\nfun main() = println(greeting("Kotlin"))\n',
  "src/test/kotlin/GreetingTest.kt": 'import kotlin.test.Test\nimport kotlin.test.assertEquals\n\nclass GreetingTest {\n    @Test\n    fun greets() = assertEquals("Hello, A, from Gradle", greeting("A"))\n}\n',
};

const health = await fetch(`${RUNNER}/healthz`).then((r) => r.json());
const docker = health.driver !== "kubernetes";
const namespace = health.namespace ?? process.env.SANDBOX_NAMESPACE ?? "dev";

const results = [];
const record = (name, ok, detail = "") => {
  results.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  — ${String(detail).replace(/\s+/g, " ").slice(ok ? 0 : -700, ok ? 160 : undefined)}` : ""}`);
};
const token = () => `Bearer ${signServiceToken(SECRET, { aud: "runner", sub: ROOM, uid: "e2e-user", name: "E2E" })}`;
const call = (method, path, body) => fetch(`${RUNNER}/rooms/${ROOM}/${path}`, { method, headers: { authorization: token(), "content-type": "application/json" }, ...(body && { body: JSON.stringify(body) }) });

const doc = new Y.Doc();
const docName = filesDocName(ROOM);
const socket = new HocuspocusProviderWebsocket({ url: COLLAB, WebSocketPolyfill: WebSocket }); // however often: a build is long enough for collab to restart
const provider = new HocuspocusProvider({ websocketProvider: socket, name: docName, document: doc, token: () => signServiceToken(SECRET, { aud: "collab", sub: docName }) });
provider.attach();
await new Promise((resolve, reject) => {
  provider.on("synced", resolve);
  setTimeout(() => reject(new Error("collab sync timed out")), 15000);
});
const dir = `gradle-${Date.now().toString(36)}`;
const write = (path, text) => createFileAtPath(doc, `${dir}/${path}`, text, null);

/** A shell script in the project's folder, run as the Run button would. */
let scripts = 0;
async function sh(script) {
  const path = `script${(scripts += 1)}.sh`;
  write(path, `cd "$(dirname "$0")" 2>/dev/null; cd /workspace/${dir}\n${script}\n`);
  const res = await fetch(`${RUNNER}/rooms/${ROOM}/runs`, {
    method: "POST",
    headers: { authorization: token(), "content-type": "application/json" },
    body: JSON.stringify({ path: `${dir}/${path}`, stateVector: Buffer.from(Y.encodeStateVector(doc)).toString("base64") }),
    signal: AbortSignal.timeout(600_000),
  });
  let output = "";
  let code = null;
  let buffer = "";
  const decoder = new TextDecoder();
  for await (const chunk of res.body) {
    buffer += decoder.decode(chunk, { stream: true });
    let i;
    while ((i = buffer.indexOf("\n")) !== -1) {
      const event = JSON.parse(buffer.slice(0, i) || "{}");
      buffer = buffer.slice(i + 1);
      if (event.type === "output") output += event.data.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "");
      if (event.type === "exit") code = event.exit?.code ?? null;
      if (event.type === "error") output += event.message;
    }
  }
  return { output, code };
}

try {
  await call("DELETE", "sandbox/installs");
  for (const [path, content] of Object.entries(PROJECT)) write(path, content);

  const off = await sh("chmod -R u+w ~/.gradle 2>/dev/null; rm -rf ~/.gradle; gradle --version");
  record("saysWhyWithInstallsOff", off.code === 1 && /This room has no internet\. Package registries open while the room's owner allows installs/.test(off.output) && !/Traceback/.test(off.output), off.output);

  await call("PUT", "sandbox/installs", { minutes: 20 });
  const started = Date.now();
  const built = await sh("gradle --console=plain run test 2>&1");
  record("buildsTestsAndRuns", built.code === 0 && built.output.includes("Hello, Kotlin, from Gradle") && built.output.includes("BUILD SUCCESSFUL"), built.output);
  record("saysWhatItGets", new RegExp(`Getting gradle-${VERSION}-bin\\. This is once per room for each version\\.`).test(built.output), built.output.slice(0, 200));
  record("inOneJava", !/single-use Daemon|Daemon will be stopped/i.test(built.output), built.output);
  console.log(`      (${Math.round((Date.now() - started) / 1000)} seconds, downloads and all)`);

  const again = await sh("gradle --version; echo ---; cat ~/.gradle/gradle.properties; echo ---; cc-tool has gradle && echo has-gradle; cc-tool add gradle && echo added; ls ~/.cc-tools/envs 2>/dev/null | grep -c '^gradle$'");
  record("theVersionTheWrapperNames", again.output.includes(`Gradle ${VERSION}`) && /(?:Launcher |Daemon )?JVM:\s+21/.test(again.output) && !/Getting/.test(again.output), again.output);
  record("roomsThatAskedForItAsATool", /has-gradle\s+added\s+0/.test(again.output), again.output);

  // In a copy outside the room's files: the wrapper's own script and jar, as a project from GitHub has them.
  const wrapper = await sh(`rm -rf /tmp/copy && cp -r . /tmp/copy && cd /tmp/copy && gradle -q wrapper --gradle-version ${VERSION} --no-validate-url && sh ./gradlew --version && sh ./gradlew -q run`);
  record("gradlewFindsItThere", wrapper.code === 0 && wrapper.output.includes(`Gradle ${VERSION}`) && wrapper.output.includes("Hello, Kotlin, from Gradle") && !/Downloading/.test(wrapper.output), wrapper.output);

  const fresh = await sh(`cd /tmp/copy && sed -i 's/${VERSION}/9.5.0/' gradle/wrapper/gradle-wrapper.properties && sh ./gradlew --version 2>&1 | head -5`);
  record("gradlewSaysWhatToDoFirst", /Run gradle once in this project instead of gradlew/.test(fresh.output), fresh.output);

  const reach = await sh(`P=http://127.0.0.1:3128
for to in https://github.com/ https://services.gradle.org/ https://release-assets.githubusercontent.com/ https://plugins.gradle.org/m2/ https://dl.google.com/dl/android/maven2/master-index.xml; do echo "$to $(curl -s -m 20 -o /dev/null -x $P -w '%{http_connect}' "$to")"; done
echo "other $(curl -s -m 20 -o /dev/null -w '%{http_code}' --path-as-is "$P/gradle/../../etc/passwd")"
echo "post $(curl -s -m 20 -o /dev/null -w '%{http_code}' -X POST -d secret "$P/gradle/gradle-${VERSION}-bin.zip")"
echo "none $(curl -s -m 20 -w ' %{http_code}' "$P/gradle/gradle-9.99.9-bin.zip")"`);
  record("githubStaysClosed", /github\.com\/ 403/.test(reach.output) && /services\.gradle\.org\/ 403/.test(reach.output) && /githubusercontent\.com\/ 403/.test(reach.output), reach.output);
  record("pluginsAndGoogleOpen", /plugins\.gradle\.org\/m2\/ 200/.test(reach.output) && /master-index\.xml 200/.test(reach.output), reach.output);
  record("theDoorIsForReleasesOnly", /other 403/.test(reach.output) && /post 403/.test(reach.output) && /none Gradle has no release called gradle-9\.99\.9-bin\.zip\s+404/.test(reach.output), reach.output);

  const wrong = await sh(`rm -rf /tmp/wrong && cp -r . /tmp/wrong && cd /tmp/wrong && rm -rf ~/.gradle/wrapper && echo distributionSha256Sum=${"0".repeat(64)} >> gradle/wrapper/gradle-wrapper.properties && gradle --version`);
  record("notADifferentFile", wrong.code === 1 && /isn't what gradle-wrapper\.properties says it should be/.test(wrong.output), wrong.output);
  const old = await sh(`cd /tmp/wrong && sed -i 's/gradle-${VERSION}/gradle-7.6.4/; /Sha256/d' gradle/wrapper/gradle-wrapper.properties && gradle --version; sed -i 's#https.*#https\\\\://mirror.example/gradle-9.6.0-bin.zip#' gradle/wrapper/gradle-wrapper.properties; gradle --version`);
  record("saysWhenItCantRun", /Gradle 7\.6\.4 doesn't run on Java 21/.test(old.output) && /comes from https:\/\/mirror\.example/.test(old.output), old.output);

  // A server's usual room has 768 MB and one processor (SANDBOX_MEMORY_MB, SANDBOX_CPUS), whatever this one has: the same build from nothing in a
  // sandbox of that size, beside the room's package proxy. Gradle's own settings were stopped there for taking too much, or never ended.
  if (docker) {
    const files = Object.entries(PROJECT).map(([path, content]) => `mkdir -p "$(dirname '${path}')" && echo ${Buffer.from(content).toString("base64")} | base64 -d > '${path}'`);
    const build = `export HOME=/home/ccuser PATH=/usr/local/bin:/usr/bin:/bin; mkdir -p ~/app && cd ~/app; ${files.join("; ")}; gradle --console=plain run test 2>&1; grep oom_kill\\  /sys/fs/cgroup/memory.events`;
    const small = spawnSync(
      "docker",
      ["run", "--rm", "--network", `container:cc-${namespace}-egress-${ROOM.toLowerCase()}`, "--memory", "768m", "--memory-swap", "768m", "--cpus", "1", "--pids-limit", "256", "--user", "0", "--tmpfs", "/tmp:mode=1777,size=256m", "-v", "/home/ccuser", "-e", `BUILD=${build}`, "--entrypoint", "bash", process.env.SANDBOX_IMAGE ?? "codechatter-sandbox:dev", "-c", 'chown 10001:10001 /home/ccuser && exec setpriv --reuid=10001 --regid=10001 --clear-groups bash -c "$BUILD"'],
      { encoding: "utf8", timeout: 500_000 },
    );
    record("inTheUsual768MB", small.status === 0 && small.stdout.includes("BUILD SUCCESSFUL") && small.stdout.includes("Hello, Kotlin, from Gradle") && /oom_kill 0/.test(small.stdout), `${small.stdout}${small.stderr}`);
  }

  await sh("gradle --version >/dev/null 2>&1");
  await call("DELETE", "sandbox/installs");
  const offline = await sh("gradle --offline -q run");
  record("worksWithInstallsOffAfterwards", offline.code === 0 && offline.output.includes("Hello, Kotlin, from Gradle"), offline.output);
} finally {
  await call("DELETE", "sandbox/installs").catch(() => {});
  await sh("rm -rf /tmp/copy /tmp/wrong ~/.gradle").catch(() => {});
  const folder = findByPath(doc, dir);
  if (folder) trash(doc, folder.id);
  await new Promise((resolve) => setTimeout(resolve, 1000));
  socket.destroy();
}
const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} passed`);
process.exit(passed === results.length ? 0 : 1);
