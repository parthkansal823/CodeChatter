/**
 * What the code blocks of Docs pages printed when they last ran, for the page to show under each. It's the room's shared run, as in the Output
 * panel, kept only by the browsers that saw it: a page holds its code, never its output.
 */
import type { RunBlock, RunExit, RunInfo } from "@codechatter/contracts";

export type BlockRun = { run: RunInfo; output: string; exit: RunExit | null };

/** The end of what one block printed; the Output panel has more. */
const KEEP = 64 * 1024;
const MOST_BLOCKS = 50;

const keyOf = ({ page, id }: RunBlock) => `${page}/${id}`;

export class BlockRuns {
  private readonly runs = new Map<string, BlockRun>();
  private readonly listeners = new Set<() => void>();

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  get(block: RunBlock): BlockRun | null {
    return this.runs.get(keyOf(block)) ?? null;
  }

  begin(run: RunInfo, output: string, exit: RunExit | null): void {
    // A run that never said it ended (the connection dropped) isn't running any more: a room runs one thing at a time.
    for (const [key, last] of this.runs) if (!last.exit && last.run.id !== run.id) this.runs.delete(key);
    if (run.block) {
      const key = keyOf(run.block);
      this.runs.delete(key);
      this.runs.set(key, { run, output: output.slice(-KEEP), exit });
      if (this.runs.size > MOST_BLOCKS) this.runs.delete(this.runs.keys().next().value!);
    }
    this.changed();
  }

  print(run: RunInfo, data: string): void {
    this.update(run, (last) => ({ ...last, output: (last.output + data).slice(-KEEP) }));
  }

  end(run: RunInfo, exit: RunExit): void {
    this.update(run, (last) => ({ ...last, exit }));
  }

  /** Hides a block's output, for you. */
  clear(block: RunBlock): void {
    if (this.runs.delete(keyOf(block))) this.changed();
  }

  private update(run: RunInfo, change: (last: BlockRun) => BlockRun): void {
    const last = run.block && this.runs.get(keyOf(run.block));
    if (!run.block || last?.run.id !== run.id) return;
    this.runs.set(keyOf(run.block), change(last));
    this.changed();
  }

  private changed() {
    this.listeners.forEach((listener) => listener());
  }
}

/** A terminal's text as lines: what a progress bar wrote over is gone, as it would be on a screen. */
export const printedLines = (output: string) =>
  output
    .replace(/\r+\n/g, "\n")
    .replace(/[^\n\r]*\r(?=[^\n\r])/g, "")
    .replace(/\r/g, "")
    .replace(/\n+$/, "");

/** How a run ended, in a few words, and whether it went well. */
export function endedAs(exit: RunExit): { text: string; ok: boolean } {
  const took = exit.durationMs < 1000 ? `${exit.durationMs} ms` : `${(exit.durationMs / 1000).toFixed(1)} s`;
  switch (exit.reason) {
    case "stopped":
      return { text: `Stopped after ${took}`, ok: false };
    case "timeout":
      return { text: "Stopped: it hit the time limit", ok: false };
    case "output-limit":
      return { text: "Stopped: too much output", ok: false };
    case "reset":
      return { text: exit.message ?? "The sandbox was restarted.", ok: false };
    case "error":
      return { text: exit.message ?? "The run failed.", ok: false };
    default:
      return exit.code === 0 ? { text: `Finished in ${took}`, ok: true } : { text: `Exited with code ${exit.code ?? "?"} after ${took}`, ok: false };
  }
}
