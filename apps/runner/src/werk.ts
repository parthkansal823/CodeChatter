/**
 * The Werk tool: n8n's open-source agent, its real command line, in the room's sandbox inside the jail like a Run. It works on the
 * room's own files, and asks the room's model through the AI gateway, so it has no key and no way out that the room's code doesn't.
 * Every run is a fresh one that keeps nothing; what it says and does is passed on as it happens (readWerkLine).
 */
import { randomBytes } from "node:crypto";
import { Writable } from "node:stream";
import { StringDecoder } from "node:string_decoder";

import { readWerkLine, WERK_LIMITS, werkPrompt, type WerkEvent, type WerkInput } from "@codechatter/contracts";

import { Collector, ended } from "./databases.js";
import { log } from "./log.js";
import { JAIL, ROOM_TOOLS_PATH } from "./plans.js";
import type { RoomSession } from "./room-session.js";
import { exitCodeOnceEnded } from "./sandbox.js";

export class WerkError extends Error {}

/** A line is one event; a step that read a big file can be a long one. Past this it's dropped, not kept in memory. */
const MAX_LINE = 4 * 1024 * 1024;

/** Whole lines out of a stream of bytes. */
export class Lines extends Writable {
  private readonly decoder = new StringDecoder("utf8");
  private rest = "";
  private skipping = false;

  constructor(private readonly onLine: (line: string) => void) {
    super();
  }

  override _write(chunk: Buffer, _encoding: BufferEncoding, done: () => void): void {
    const parts = this.decoder.write(chunk).split("\n");
    for (const [index, part] of parts.entries()) {
      if (!this.skipping) this.rest += part;
      if (this.rest.length > MAX_LINE) {
        this.rest = "";
        this.skipping = true;
      }
      if (index === parts.length - 1) break;
      if (!this.skipping && this.rest.trim()) this.onLine(this.rest);
      this.rest = "";
      this.skipping = false;
    }
    done();
  }
}

/** One at a time in a room: two would edit the same files under each other. */
const busy = new WeakSet<RoomSession>();

/** Passes on what Werk does, and always ends with "done" or an error. */
export async function runWerk(session: RoomSession, input: WerkInput, signal: AbortSignal, send: (event: WerkEvent) => void): Promise<void> {
  if (busy.has(session)) throw new WerkError("Werk is already working in this room. Wait for it to finish, or ask whoever started it to stop it.");
  busy.add(session);
  const { sandbox } = session;
  const folder = `/tmp/cc-werk-${randomBytes(6).toString("hex")}`;
  try {
    const prompt = Buffer.from(werkPrompt(input), "utf8");
    // The exec's stdin can't be closed on its own on every Docker, so the prompt is read by its size. $1 is that, $2 the folder, $3 the policy.
    // "yolo" is Werk's name for not asking before each command: the sandbox is what keeps them in, as it does a terminal's.
    const script = [
      // Files and folders it makes are the room's: the sync agent has to be able to change them.
      `umask 002; ${ROOM_TOOLS_PATH}`,
      'command -v werk >/dev/null || { echo "cc-werk: missing" >&2; exit 127; }',
      'mkdir -p "$2" || exit 1',
      "trap 'rm -rf \"$2\"' EXIT",
      'head -c "$1" > "$2/prompt.txt"',
      "export DO_NOT_TRACK=1 TELEMETRY_DISABLED=1 NO_COLOR=1",
      `timeout -k 10 ${WERK_LIMITS.minutes * 60} werk --ephemeral --cwd /workspace --model custom/default --base-url "$OPENAI_BASE_URL" --policy "$3" --max-steps ${WERK_LIMITS.steps} --output stream-json < "$2/prompt.txt" &`,
      'echo $! > "$2/pid"',
      "wait $!",
      'exit "$?"',
    ].join("\n");
    const handle = await sandbox.exec([JAIL, "sh", "-c", script, "cc-werk", String(prompt.length), folder, input.mode === "change" ? "yolo" : "read-only"], { tty: false, stdin: true });
    const last: { event?: WerkEvent } = {};
    const stdout = new Lines((line) => {
      const event = readWerkLine(line);
      if (!event) return;
      if (event.type === "done" || event.type === "error") last.event = event;
      else send(event);
    });
    const stderr = new Collector(16 * 1024);
    handle.demux(stdout, stderr);
    const finished = ended(handle.stream);
    handle.stream.write(prompt);
    const stop = () => {
      void sandbox
        .exec(["sh", "-c", `kill -TERM "$(cat ${folder}/pid)" 2>/dev/null; true`], { tty: false })
        .then((killer) => killer.stream.resume())
        .catch((error: unknown) => log.warn(`couldn't stop Werk: ${String(error)}`));
    };
    signal.addEventListener("abort", stop, { once: true });
    if (signal.aborted) stop();
    await finished;
    signal.removeEventListener("abort", stop);
    const code = await exitCodeOnceEnded(handle);
    handle.stream.destroy();
    if (signal.aborted) throw new WerkError("Stopped.");
    if (code === 127 && stderr.text().includes("cc-werk: missing")) throw new WerkError("This room's sandbox doesn't have Werk yet: its image needs rebuilding (pnpm sandbox:build).");
    if (code === 124 || code === 137) throw new WerkError(`Werk took longer than ${WERK_LIMITS.minutes} minutes, or needed more memory than the sandbox has, and was stopped.`);
    if (code === 3) throw new WerkError(`Werk stopped after ${WERK_LIMITS.steps} steps without finishing. Ask it to carry on, or give it a smaller task.`);
    if (last.event) return send(last.event);
    throw new WerkError(`Werk couldn't start: ${stderr.text().trim().slice(-600) || `exit code ${code}`}`);
  } finally {
    busy.delete(session);
  }
}
