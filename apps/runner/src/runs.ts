import { runKeyFor, type RunBlock, type RunExit, type RunExitReason, type RunInfo, type RunnerEvent, type RunSnapshot } from "@codechatter/contracts";
import { randomUUID } from "node:crypto";
import type { Duplex } from "node:stream";

import { log } from "./log.js";
import { recordRun } from "./metrics.js";
import { commandFor, planFor, type RunContext } from "./plans.js";
import type { ExecHandle, RoomSandbox } from "./sandbox.js";

const OUTPUT_LIMIT = 2 * 1024 * 1024; // per run; then the run is stopped
const SNAPSHOT_BYTES = 64 * 1024; // kept for people who open the room mid-run
const FLUSH_MS = 25; // output is sent in small batches, not per write()
const MOST_UNREAD = 4 * 1024 * 1024; // typed into a program that isn't reading

type Active = {
  info: RunInfo;
  handle: ExecHandle;
  startedAt: number;
  bytes: number;
  stopReason: RunExitReason | null;
  /** Why it was ended, in words, when that isn't plain from the reason. */
  message?: string;
  done: Promise<RunExit>;
  timeout: NodeJS.Timeout;
};

export class RunError extends Error {}

/**
 * The room's runs: one at a time, shared by everyone in the room. Starting a
 * new run stops the current one (like pressing Run again in an IDE).
 */
export class RunManager {
  private active: Active | null = null;
  /** The last start asked for: they're taken one at a time. */
  private starting: Promise<unknown> = Promise.resolve();
  private last: { info: RunInfo; output: string; exit: RunExit | null } | null = null;

  constructor(
    private readonly sandbox: RoomSandbox,
    private readonly timeoutMs: number,
  ) {}

  get running(): boolean {
    return this.active !== null;
  }

  snapshot(): RunSnapshot {
    return { run: this.last?.info ?? null, output: this.last?.output ?? "", exit: this.last?.exit ?? null };
  }

  /**
   * Start a run and stream its events. `prepare` brings the sandbox's files
   * up to date first (the state-vector barrier); it runs after the previous
   * run has stopped, so the new one never overlaps it. A page's block isn't one
   * of the room's files: `prepare` says where it put the code, and what to set
   * before running it.
   */
  async start(...asked: Parameters<RunManager["begin"]>): Promise<RunExit> {
    // Two at once would both find nothing running, and the room would lose sight of one of them.
    const begun = this.starting.then(() => this.begin(...asked));
    this.starting = begun.catch(() => undefined);
    return (await begun).done;
  }

  private async begin(
    request: { roomId: string; path: string; user: { id: string; name: string } } | { roomId: string; block: RunBlock; user: { id: string; name: string } },
    prepare: () => Promise<{ fileExists: boolean; context?: RunContext; placed?: { name: string; file: string; before: string } }>,
    emit: (event: RunnerEvent) => void,
  ): Promise<Active> {
    if (this.active) await this.stop("stopped");

    const { fileExists, context, placed } = await prepare();
    const path = "path" in request ? request.path : (placed?.name ?? "");
    if (!fileExists) throw new RunError(`${path} doesn't exist any more.`);
    // Once the files are up to date: the room's own commands are in one of them.
    const plan = planFor(path, context);
    if (!plan) throw new RunError(`Nothing says how to run ${path} yet. Add a command for "${runKeyFor(path)}" under "run" in .codechatter/room.json.`);

    const id = randomUUID().slice(0, 8);
    const info: RunInfo = {
      id,
      roomId: request.roomId,
      path,
      ...("block" in request && { block: request.block }),
      command: plan.display,
      startedBy: request.user,
      startedAt: new Date().toISOString(),
    };
    const handle = await this.sandbox.exec(commandFor(placed ? { ...plan, script: placed.before + plan.script } : plan, placed?.file ?? path, id), { tty: true, cols: 120, rows: 30, program: true });
    this.last = { info, output: "", exit: null };
    emit({ type: "started", run: info });

    let resolveDone!: (exit: RunExit) => void;
    const active: Active = {
      info,
      handle,
      startedAt: Date.now(),
      bytes: 0,
      stopReason: null,
      done: new Promise((resolve) => (resolveDone = resolve)),
      timeout: setTimeout(() => void this.end(active, "timeout"), this.timeoutMs),
    };
    this.active = active;
    this.pump(active, handle.stream, emit, resolveDone);
    return active;
  }

  /** Keystrokes for the running program. Only the person who started it may type. One that isn't reading loses them past a large paste, as in a terminal. */
  input(runId: string, userId: string, data: string): boolean {
    const active = this.active;
    if (!active || active.info.id !== runId || active.info.startedBy.id !== userId) return false;
    if (active.handle.stream.writableLength < MOST_UNREAD) active.handle.stream.write(data);
    return true;
  }

  /** The sandbox is about to stop, and the run with it: what it's told ended it. */
  endsWith(message: string): void {
    if (!this.active) return;
    this.active.stopReason ??= "error";
    this.active.message = message;
  }

  async stop(reason: RunExitReason = "stopped"): Promise<void> {
    if (this.active) await this.end(this.active, reason);
  }

  /** Ctrl-C first (programs can clean up), then kill the process group, then give up on it. */
  private async end(active: Active, reason: RunExitReason): Promise<void> {
    active.stopReason ??= reason;
    active.handle.stream.write("\x03");
    if (await settlesWithin(active.done, 1500)) return;

    const pidFile = `/tmp/cc-run-${active.info.id}.pid`;
    try {
      const killer = await this.sandbox.exec(["sh", "-c", `kill -KILL -- -"$(cat ${pidFile})" 2>/dev/null; kill -KILL "$(cat ${pidFile})" 2>/dev/null; true`], { tty: false });
      killer.stream.resume();
    } catch (error) {
      // Can't even exec: the sandbox is out of processes. Restart it.
      log.warn(`stop via kill failed (${String(error)}); resetting the sandbox`);
      active.stopReason = "reset";
      await this.sandbox.reset().catch((e) => log.error("sandbox reset failed", e));
    }
    if (!(await settlesWithin(active.done, 1500))) active.handle.stream.destroy();
    await settlesWithin(active.done, 1000);
  }

  private pump(active: Active, stream: Duplex, emit: (event: RunnerEvent) => void, resolveDone: (exit: RunExit) => void): void {
    const decoder = new TextDecoder("utf-8");
    let pending = "";
    let timer: NodeJS.Timeout | null = null;

    const flush = () => {
      timer = null;
      if (!pending) return;
      emit({ type: "output", runId: active.info.id, data: pending });
      if (this.last?.info.id === active.info.id) this.last.output = (this.last.output + pending).slice(-SNAPSHOT_BYTES);
      pending = "";
    };

    stream.on("data", (chunk: Buffer) => {
      if (active.bytes > OUTPUT_LIMIT) return;
      active.bytes += chunk.length;
      pending += decoder.decode(chunk, { stream: true });
      if (active.bytes > OUTPUT_LIMIT) {
        pending += "\r\n\x1b[33m[CodeChatter] Output limit reached (2 MB). Stopping the run.\x1b[0m\r\n";
        void this.end(active, "output-limit");
      }
      if (pending.length > 16_384) flush();
      else timer ??= setTimeout(flush, FLUSH_MS);
    });

    let finished = false;
    const finish = async () => {
      if (finished) return;
      finished = true;
      if (timer) clearTimeout(timer);
      pending += decoder.decode();
      flush();
      clearTimeout(active.timeout);
      const code = await active.handle.exitCode().catch(() => null);
      const output = this.last?.info.id === active.info.id ? this.last.output : "";
      const exhausted = code !== null && code >= 126 && /Resource temporarily unavailable|unable to start container process/i.test(output);
      const outOfMemory = active.handle.outOfMemory?.() ?? false;
      const exit: RunExit = {
        runId: active.info.id,
        code,
        reason: exhausted || outOfMemory ? "reset" : (active.stopReason ?? "exit"),
        durationMs: Date.now() - active.startedAt,
        ...(active.message && { message: active.message }),
        ...(exhausted && { message: "The sandbox ran out of processes and was restarted. Run it again." }),
        ...(outOfMemory && { message: "The sandbox ran out of memory and stopped. The next run starts it again." }),
      };
      if (exhausted) await this.sandbox.reset().catch((e) => log.error("sandbox reset failed", e));
      if (this.last?.info.id === active.info.id) this.last.exit = exit;
      if (this.active === active) this.active = null;
      recordRun(active.info.path, exit);
      emit({ type: "exit", exit });
      resolveDone(exit);
    };
    stream.on("end", () => void finish());
    stream.on("close", () => void finish());
    stream.on("error", () => void finish());
  }
}

function settlesWithin(promise: Promise<unknown>, ms: number): Promise<boolean> {
  return Promise.race([promise.then(() => true), new Promise<boolean>((resolve) => setTimeout(() => resolve(false), ms))]);
}
