/**
 * The Pipelines tool: a room's pipelines (pipelines/*.yaml), read and run in its sandbox by sandbox/image/pipeline.py. A run carries on in there after this
 * returns. While one does, PipelineWatch keeps the sandbox up, whether or not anyone's looking, and tells the API how it ended.
 */
import type { PipelineRun, PipelineRunnerInput, PipelineStatus } from "@codechatter/contracts";

import type { Download } from "./databases.js";
import type { RoomSandbox } from "./sandbox.js";
import { lastLine, runScript } from "./sandbox-script.js";
import { openScript } from "./sqlite.js";

const SCRIPT = "/usr/local/lib/codechatter/pipeline.py";
export const LOOK_EVERY_MS = 4_000;
/** A sandbox that doesn't answer this many times in a row has stopped, and its runs with it. */
const MOST_MISSES = 5;

export class PipelineError extends Error {}

export async function askPipelines(sandbox: RoomSandbox, input: PipelineRunnerInput, by: string): Promise<unknown> {
  const done = await runScript(sandbox, SCRIPT, { ...input, by }, { seconds: 30, maxOutput: 4 * 1024 * 1024, program: true });
  if (done.missing) throw new PipelineError("This room's sandbox doesn't have pipelines yet. Restarting the sandbox brings it up to date.");
  if (done.code === 124) throw new PipelineError("That took too long and was stopped.");
  if (done.cut) throw new PipelineError("The answer was too big to read back.");
  if (done.code !== 0) throw new PipelineError(`It couldn't read the pipelines: ${lastLine(done.stderr) || `exit code ${done.code}`}`);
  const parsed = JSON.parse(done.stdout) as { error?: unknown };
  if (typeof parsed.error === "string") throw new PipelineError(parsed.error);
  return parsed;
}

/** Sends a file of a run, by names that have been checked. */
const SEND = `
import json, os, shutil, sys
asked = json.loads(sys.stdin.readline())
with open(os.path.expanduser(f"~/pipelines/runs/{asked['id']}/{asked['step']}.zip"), "rb") as file:
    shutil.copyfileobj(file, sys.stdout.buffer, 1024 * 1024)
`;

/** What a step kept, streamed as it's read. */
export async function openKept(sandbox: RoomSandbox, id: string, step: string): Promise<Download> {
  const run = (await askPipelines(sandbox, { op: "run", id }, "")) as PipelineRun;
  const [stage = -1, number = -1] = step.split("-").map(Number);
  const found = run.stages[stage]?.steps[number];
  if (!found?.kept?.files) throw new PipelineError(found?.kept?.problem ?? "That step kept no files.");
  const name = `${run.path.replace(/^.*\/|\.ya?ml$/g, "")}-${found.name}`.replaceAll("/", "-").slice(0, 80);
  return openScript(sandbox, SEND, { op: "kept", id, step }, { name, extension: "zip", contentType: "application/zip" });
}

type Watched = {
  /** What's running and waiting in the room, or null when its sandbox is gone. */
  status: () => Promise<PipelineStatus | null>;
  run: (id: string) => Promise<PipelineRun>;
  /** Someone's work is going on: the sandbox isn't idle. */
  touch: () => void;
  ended: (run: PipelineRun) => void;
};

/** Rooms with a pipeline going, looked at until none is. */
export class PipelineWatch {
  private readonly rooms = new Map<string, { timer: NodeJS.Timeout; going: Set<string>; misses: number; looking: boolean }>();

  constructor(private readonly every = LOOK_EVERY_MS) {}

  /** `id` has just been started. Watching a room that's watched already adds to it. */
  watch(roomId: string, id: string, room: Watched): void {
    const already = this.rooms.get(roomId);
    if (already) {
      already.going.add(id);
      return;
    }
    const watched = { timer: setInterval(() => void this.look(roomId, room), this.every), going: new Set([id]), misses: 0, looking: false };
    watched.timer.unref();
    this.rooms.set(roomId, watched);
  }

  watches(roomId: string): boolean {
    return this.rooms.has(roomId);
  }

  forget(roomId: string): void {
    clearInterval(this.rooms.get(roomId)?.timer);
    this.rooms.delete(roomId);
  }

  private async look(roomId: string, room: Watched): Promise<void> {
    const watched = this.rooms.get(roomId);
    if (!watched || watched.looking) return;
    watched.looking = true;
    try {
      const before = new Set(watched.going);
      const status = await room.status();
      if (!status) return this.forget(roomId);
      watched.misses = 0;
      const going = new Set([...(status.running ? [status.running.id] : []), ...status.waiting.map((one) => one.id)]);
      if (going.size) room.touch();
      for (const id of before) {
        if (going.has(id)) continue;
        watched.going.delete(id);
        room.ended(await room.run(id));
      }
      for (const id of going) watched.going.add(id);
      if (!watched.going.size) this.forget(roomId);
    } catch {
      watched.misses += 1;
      if (watched.misses >= MOST_MISSES) this.forget(roomId);
    } finally {
      watched.looking = false;
    }
  }
}
