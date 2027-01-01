/**
 * Pre-warm the templates' installs (roadmap §14 C), like building the sandbox image:
 *   pnpm sandbox:warm              every template with an install in its room.json
 *   pnpm sandbox:warm react flask  just those
 *   pnpm sandbox:warm --force      again, even those already warm
 * Each install runs once, in a clean container of the sandbox image with ordinary
 * internet access (never in a room), at /workspace as rooms have it, and what it puts in
 * place (node_modules, .venv) is archived in the warm volume. Rooms see that volume
 * read-only and unpack the archive whose dependency files match theirs (warm-cache.ts).
 *
 * An Android app's packages come with its first build, so for the android, expo and flutter templates that's built once here, and Gradle, the libraries
 * and what the build made of them are kept in the volume's gradle folder (warm-gradle.py), where rooms' gradle command finds them. It takes Google's
 * Android SDK, whose licence somebody has to accept: whoever runs this says so with ANDROID_LICENCE=accepted, and without that it's skipped. The SDK
 * isn't kept.
 *
 * Flutter itself is one download of a gigabyte and a half, so for the flutter template that's kept as well: the whole SDK, unpacked, in the volume's flutter
 * folder. Rooms' flutter command copies it from there (sandbox/image/flutter), and it needs no licence of Google's.
 */
import { readFileSync } from "node:fs";
import { PassThrough } from "node:stream";

import { ROOM_CONFIG_PATH, RoomConfig } from "@codechatter/contracts";
import { TEMPLATE_FILES, templateFiles } from "@codechatter/workspace-model";
import Docker from "dockerode";

import { EGRESS_HOSTS } from "../src/egress.js";
import { loadEnv } from "../src/env.js";
import { MANIFESTS, warmArchive, warmFolder, warmGradle, warmVolume } from "../src/warm-cache.js";

const env = loadEnv();
const docker = new Docker();
const volume = warmVolume(env.SANDBOX_NAMESPACE);
const args = process.argv.slice(2);
const force = args.includes("--force");
const wanted = args.filter((arg) => !arg.startsWith("--"));

/** A command in a throwaway container of the sandbox image, its output shown with a prefix; its exit code. */
async function run(label: string, user: string, script: string, extraEnv: string[] = [], { large = false } = {}): Promise<{ code: number; out: string }> {
  const container = await docker.createContainer({
    Image: env.SANDBOX_IMAGE,
    User: user,
    Entrypoint: ["bash", "-c", script],
    Cmd: [],
    WorkingDir: "/workspace",
    Env: ["HOME=/home/ccuser", "PATH=/usr/local/bin:/usr/bin:/bin:/home/ccuser/.local/bin", "LANG=C.UTF-8", "npm_config_update_notifier=false", "npm_config_fund=false", ...extraEnv],
    HostConfig: {
      // At /workspace, as in a room, so paths baked into the install (a venv's) still hold there. What a build makes can be gigabytes, so that's on the disk.
      Mounts: [{ Type: "volume", Source: volume, Target: "/out" }, ...(large ? [{ Type: "volume" as const, Source: "", Target: "/workspace" }] : [])],
      Tmpfs: { ...(!large && { "/workspace": "rw,exec,uid=10001,gid=10001,size=4g" }), "/tmp": "rw,exec,size=1g,mode=1777" },
      NetworkMode: "bridge",
    },
  });
  const stream = await container.attach({ stream: true, stdout: true, stderr: true });
  let out = "";
  const output = new PassThrough();
  output.on("data", (chunk: Buffer) => {
    out += chunk.toString();
    for (const line of chunk.toString().split("\n").filter(Boolean)) process.stdout.write(`  ${label} | ${line}\n`);
  });
  container.modem.demuxStream(stream, output, output);
  await container.start();
  const { StatusCode } = (await container.wait()) as { StatusCode: number };
  await container.remove({ force: true, v: true }).catch(() => {});
  return { code: StatusCode, out };
}

const image = await docker.getImage(env.SANDBOX_IMAGE).inspect().catch(() => null);
if (!image) throw new Error(`The sandbox image ${env.SANDBOX_IMAGE} isn't built. Run pnpm sandbox:build (or sandbox:build:full) first.`);
// The volume belongs to the sandbox user, so the warm containers (as that user) can write to it.
await run("setup", "0", "chown 10001:10001 /out && chmod 755 /out");
const existing = new Set((await run("setup", "10001", "ls -1 /out")).out.split("\n").map((line) => line.trim()));

/** Writes the template's files as a room has them, from CC_FILES. */
const WRITE = `node -e 'const fs=require("fs"),path=require("path");for(const f of JSON.parse(Buffer.from(process.env.CC_FILES,"base64").toString())){const p=path.join("/workspace",f.path);fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,f.content)}'`;
const base64 = (text: string) => Buffer.from(text).toString("base64");

/** What builds each template's app for phones, as its room would (for a Kotlin one its tests too, so both start quickly), and the kind that is to the gradle command. */
const GRADLE_BUILDS: Record<string, { kind: string; build: string }> = {
  android: { kind: "android", build: "gradle --console=plain assembleDebug testDebugUnitTest" },
  expo: { kind: "react-native", build: "npm install && npm run apk" },
  flutter: { kind: "flutter", build: "INSTALL && flutter build apk --target-platform android-arm64" },
};
const keep = readFileSync(new URL("warm-gradle.py", import.meta.url), "utf8");

/** Whether the template's build is kept now, or was already; null when there's a reason not to try. `made`: what else it was made with (Flutter's version). */
async function warmBuild(id: string, files: { path: string; content: string }[], install: string, made: string): Promise<boolean | null> {
  const { kind, build: words } = GRADLE_BUILDS[id]!;
  const build = words.replace("INSTALL", () => install);
  const name = warmGradle(kind, `${build}\0${made}\0${keep}`, files);
  if (existing.has(name) && !force) {
    console.log(`${id}: already warm (${name})`);
    return true;
  }
  if (process.env.ANDROID_LICENCE !== "accepted") {
    console.log(`${id}: skipped. Building it takes Google's Android SDK: read its licence (https://developer.android.com/studio/terms), and if you accept it, run this again with ANDROID_LICENCE=accepted.`);
    return null;
  }
  console.log(`${id}: building (${build})…`);
  const started = Date.now();
  const script = [
    "set -e",
    WRITE,
    // The same proxy as a room's, for the gradle command: it gets Gradle through it, and checks what it gets.
    "node /opt/ccagent/egress.mjs >/tmp/proxy.log 2>&1 &",
    "until (echo >/dev/tcp/127.0.0.1/3128) 2>/dev/null; do sleep 0.2; done",
    "sdk=/usr/local/lib/codechatter/android.py",
    `hash=$(echo '{"op":"licence"}' | python3 -I $sdk | python3 -I -c 'import json, sys; print(json.load(sys.stdin)["hash"])')`,
    `echo "{\\"op\\":\\"accept\\",\\"hash\\":\\"$hash\\"}" | python3 -I $sdk`,
    "echo",
    // The libraries kept before are known to this build too, so they stay useful to the rooms that have them.
    "if [ -d /out/gradle/modules/modules-2 ]; then mkdir -p ~/.gradle/caches; cp -r /out/gradle/modules/modules-2 ~/.gradle/caches/; fi",
    // Flutter itself from what's kept, as in a room (its command looks where rooms have it).
    "if [ -d /out/flutter ]; then mkdir -p ~/.flutter-sdk; for kept in /out/flutter/*.ok; do cp -a \"${kept%.ok}\" \"$kept\" ~/.flutter-sdk/; done; fi",
    `cd /workspace && ${build}`,
    `echo "$CC_KEEP" | base64 -d | python3 -I - ~/.gradle ~/.android-sdk /out/gradle ${kind}`,
    // One note for each kind: what was kept from an older template's build is gone. The ones without a kind are from before there were any.
    `rm -f /out/gradle-${kind}-*.warm; find /out -maxdepth 1 -regextype posix-extended -regex '/out/gradle-[0-9a-f]{32}\\.warm' -delete; touch /out/${name}`,
  ].join("\n");
  const { code } = await run(id, "10001", script, [`CC_FILES=${base64(JSON.stringify(files))}`, `CC_KEEP=${base64(keep)}`, `EGRESS_ALLOW=${EGRESS_HOSTS}`, `EGRESS_UNTIL=${Date.now() + 6 * 60 * 60_000}`], { large: true });
  console.log(code === 0 ? `${id}: warm in ${Math.round((Date.now() - started) / 1000)}s (${name})` : `${id}: the build failed (exit code ${code}); rooms from it will build as usual.`);
  return code === 0;
}

/** The Flutter that rooms get when their project names none, fetched and checked by the rooms' own command. Its version once it's kept, or null. */
async function warmFlutter(id: string): Promise<string | null> {
  const started = Date.now();
  const script = [
    "set -e",
    `version=$(sed -n 's/^RECENT = "\\([0-9.]*\\)"$/\\1/p' /usr/local/bin/flutter); test -n "$version"; echo "version=$version"; kept="/out/flutter/$version"`,
    `if [ -f "$kept.ok" ] && [ -z "$CC_FORCE" ]; then echo "Flutter $version is kept already"; exit 0; fi`,
    "node /opt/ccagent/egress.mjs >/tmp/proxy.log 2>&1 &",
    "until (echo >/dev/tcp/127.0.0.1/3128) 2>/dev/null; do sleep 0.2; done",
    "cd /tmp && flutter --version",
    // Put in place whole. Rooms look for the note first, and get Flutter from Google while there's none.
    'mkdir -p /out/flutter && rm -f "$kept.ok" && rm -rf "$kept" "$kept.part" && cp -a ~/.flutter-sdk/"$version" "$kept.part" && mv "$kept.part" "$kept" && touch "$kept.ok"',
    // What was kept for an older one is 2.6 GB that new rooms don't ask for.
    'for old in /out/flutter/*; do case "$old" in "$kept"|"$kept.ok") ;; *) rm -f "$old.ok"; rm -rf "$old";; esac; done',
  ].join("\n");
  console.log(`${id}: getting Flutter…`);
  const { code, out } = await run(id, "10001", script, [`CC_FORCE=${force ? "1" : ""}`, `EGRESS_ALLOW=${EGRESS_HOSTS}`, `EGRESS_UNTIL=${Date.now() + 60 * 60_000}`]);
  console.log(code === 0 ? `${id}: warm in ${Math.round((Date.now() - started) / 1000)}s` : `${id}: that failed (exit code ${code}); rooms get Flutter from Google as usual.`);
  return code === 0 ? (/^version=(.+)$/m.exec(out)?.[1] ?? "") : null;
}

let failed = 0;
for (const id of Object.keys(TEMPLATE_FILES).filter((id) => !wanted.length || wanted.includes(id))) {
  const files = templateFiles(id);
  const roomJson = files.find((file) => file.path === ROOM_CONFIG_PATH);
  const config = roomJson ? RoomConfig.safeParse(JSON.parse(roomJson.content)) : null;
  const made = id === "flutter" ? await warmFlutter(id) : "";
  if (made === null) {
    failed++;
    continue;
  }
  if (GRADLE_BUILDS[id] && (await warmBuild(id, files, config?.data?.install ?? "true", made)) === false) failed++;
  if (!config?.success) continue;
  const manifests = new Map(files.filter((file) => MANIFESTS.includes(file.path)).map((file) => [file.path, file.content]));
  const archive = warmArchive(config.data, manifests);
  const folder = warmFolder(config.data);
  if (!archive || !folder || !config.data.installed) continue;
  const name = archive.split("/").pop()!;
  if (existing.has(name) && !force) {
    console.log(`${id}: already warm (${name})`);
    continue;
  }
  console.log(`${id}: installing (${config.data.install})…`);
  const started = Date.now();
  // The template's files, written as a room has them; then its install, checked, then archived.
  const script = [
    "set -e",
    WRITE,
    "cd /workspace",
    config.data.install,
    `test -e '${config.data.installed}'`,
    `tar -cf '/out/${name}.part' '${folder}'`,
    `mv '/out/${name}.part' '/out/${name}'`,
  ].join("\n");
  const { code } = await run(id, "10001", script, [`CC_FILES=${base64(JSON.stringify(files))}`]);
  if (code === 0) console.log(`${id}: warm in ${Math.round((Date.now() - started) / 1000)}s (${name})`);
  else {
    failed++;
    console.log(`${id}: the install failed (exit code ${code}); rooms from it will install as usual.`);
  }
}
process.exit(failed ? 1 : 0);
