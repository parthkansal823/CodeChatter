/**
 * Where "When did it break?" (when-broke.ts) tries earlier versions: a throwaway container
 * with no network, so the room's own files and what's running there are never touched.
 *  - Packages aren't in the room's history, so the ones installed now are copied in, from the
 *    room's volume mounted read-only. A version that needs others fails, as it would by hand.
 *  - Between versions, everything but those packages is removed, and any process left running ends.
 */
import { PassThrough } from "node:stream";

import type Docker from "dockerode";

import type { Env } from "./env.js";
import { JudgeBox, type BoxFile } from "./judge-box.js";
import { JAIL, ROOM_TOOLS_PATH } from "./plans.js";
import { exitCodeOnceEnded } from "./sandbox.js";
import type { Outcome } from "./when-broke.js";

/** Folders package managers install into. Not build outputs: those must be made again for each version. */
const PACKAGE_FOLDERS = ["node_modules", ".venv", "venv", "vendor"];
const named = PACKAGE_FOLDERS.map((name) => `-name ${name}`).join(" -o ");
const MAX_OUTPUT = 32 * 1024;

/** The room goes on meanwhile, so packages can be on their way out as they're copied: what's gone by then is left out, and anything else ends it. */
const COPY_PACKAGES = `cd /room 2>/dev/null || exit 0
find . -maxdepth 4 -type d \\( ${named} \\) -prune -print0 | while IFS= read -r -d '' folder; do
  mkdir -p "/workspace/$(dirname "$folder")" || exit 1
  LC_ALL=C cp -a "$folder" "/workspace/$folder" 2> /tmp/copying && continue
  [ -s /tmp/copying ] && ! grep -qvE ': No such file or directory$|as it was replaced while being copied$' /tmp/copying && continue
  head -c 500 /tmp/copying
  exit 1
done`;

/** Ends every process but the container's own two (init and its sleep) and this one, then clears the last version away. */
const CLEAR = `for entry in /proc/[0-9]*; do
  pid=\${entry#/proc/}
  [ "$pid" = 1 ] || [ "$pid" = $$ ] && continue
  read -r -d '' command < "$entry/cmdline" 2>/dev/null
  parent=$(awk '/^PPid:/{print $2}' "$entry/status" 2>/dev/null)
  [ "$command" = sleep ] && [ "$parent" = 1 ] && [ "$pid" -lt 20 ] && continue
  kill -9 "$pid" 2>/dev/null
done
cd /workspace && find . -mindepth 1 -type d \\( ${named} \\) -prune -o ! -type d -exec rm -f {} +
find . -mindepth 1 -type d \\( ${named} \\) -prune -o -type d -print0 | sort -rz | xargs -0 -r rmdir --ignore-fail-on-non-empty
find /tmp -mindepth 1 -delete 2>/dev/null
true`;

/** The room's home is read-only here, so what tools keep there goes to /tmp. */
const CACHES = ["XDG_CACHE_HOME=/tmp/.cache", "GOCACHE=/tmp/.go", "npm_config_cache=/tmp/.npm", "PYTHONDONTWRITEBYTECODE=1", "CI=1"];

export type Tried = { outcome: Outcome; exitCode: number | null; output: string; ms: number };

/** What an exit code says. 124 and 137 are `timeout` ending it; 125 is git bisect's "can't tell"; 126 and 127, no such command. */
export function outcomeOf(exitCode: number | null): Outcome {
  if (exitCode === 0) return "pass";
  return exitCode === null || [124, 125, 126, 127, 137].includes(exitCode) ? "skip" : "fail";
}

export class VersionBox {
  private constructor(private readonly box: JudgeBox) {}

  static async open(docker: Docker, env: Env, room: { id: string; image: string; workspace: string; home: string }, lifetimeSeconds: number): Promise<VersionBox> {
    // Mounting a volume that isn't there would make it: a room whose sandbox never ran has neither.
    const exists = async (name: string) => docker.getVolume(name).inspect().then(() => true, () => false);
    const mounts = [];
    if (await exists(room.workspace)) mounts.push({ volume: room.workspace, at: "/room" });
    if (await exists(room.home)) mounts.push({ volume: room.home, at: "/home/ccuser" });
    const box = await JudgeBox.open(docker, env, room.id, room.image, [], { mounts, lifetimeSeconds });
    const versions = new VersionBox(box);
    try {
      const copied = await versions.capture(["bash", "-c", COPY_PACKAGES]);
      if (copied.exitCode !== 0) throw new Error(`the room's packages couldn't be copied (${copied.exitCode}): ${copied.output.trim()}`);
      return versions;
    } catch (error) {
      await box.close();
      throw error;
    }
  }

  async run(files: BoxFile[], command: string, timeoutSeconds: number): Promise<Tried> {
    const cleared = await this.capture(["bash", "-c", CLEAR]);
    if (cleared.exitCode !== 0) return { outcome: "skip", ...cleared };
    await this.box.put(files);
    const script = `umask 002; ${ROOM_TOOLS_PATH}exec timeout -k 2 ${timeoutSeconds} sh -c "$1"`;
    const ran = await this.capture([JAIL, "sh", "-c", script, "cc-when-broke", command]);
    return { outcome: outcomeOf(ran.exitCode), ...ran };
  }

  close(): Promise<void> {
    return this.box.close();
  }

  /** Run to the end; the last part of what it printed, where a test's failure is. */
  private async capture(cmd: string[]): Promise<{ exitCode: number | null; output: string; ms: number }> {
    const started = Date.now();
    const handle = await this.box.exec(cmd, { tty: false, stdin: false, env: CACHES });
    const out = new PassThrough();
    handle.demux(out, out);
    let output = "";
    out.on("data", (chunk: Buffer) => (output = (output + chunk.toString("utf8")).slice(-MAX_OUTPUT)));
    await new Promise<void>((resolve) => {
      for (const event of ["end", "close", "error"]) handle.stream.on(event, () => resolve());
    });
    return { exitCode: await exitCodeOnceEnded(handle), output, ms: Date.now() - started };
  }
}
