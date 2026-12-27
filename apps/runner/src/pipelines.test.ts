import type { PipelineRun, PipelineStatus } from "@codechatter/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PipelineWatch } from "./pipelines.js";

const going = (running: string | null, ...waiting: string[]) => ({ running: running && { id: running }, waiting: waiting.map((id) => ({ id })), last: null }) as unknown as PipelineStatus;

describe("PipelineWatch", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  function room(answers: (PipelineStatus | null | Error)[]) {
    const ended: string[] = [];
    let touched = 0;
    return {
      ended,
      touched: () => touched,
      status: () => {
        const next = answers.length > 1 ? answers.shift()! : answers[0]!;
        return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
      },
      run: (id: string) => Promise.resolve({ id, state: "succeeded" } as unknown as PipelineRun),
      touch: () => void (touched += 1),
      ended_: (run: PipelineRun) => void ended.push(run.id),
    };
  }
  const start = (watch: PipelineWatch, id: string, it: ReturnType<typeof room>) => watch.watch("ROOM01", id, { status: it.status, run: it.run, touch: it.touch, ended: it.ended_ });

  it("keeps the sandbox up while a run goes on, tells each one's end once, then stops looking", async () => {
    const watch = new PipelineWatch(1000);
    const it = room([going("a", "b"), going("a", "b"), going("b"), going(null)]);
    start(watch, "a", it);
    start(watch, "b", it);
    await vi.advanceTimersByTimeAsync(2000);
    expect([it.touched(), it.ended]).toEqual([2, []]);
    await vi.advanceTimersByTimeAsync(2000);
    expect(it.ended).toEqual(["a", "b"]);
    expect(watch.watches("ROOM01")).toBe(false);
    await vi.advanceTimersByTimeAsync(5000);
    expect(it.ended).toEqual(["a", "b"]);
  });

  it("hears of one that was over before the first look", async () => {
    const watch = new PipelineWatch(1000);
    const it = room([going(null)]);
    start(watch, "quick", it);
    await vi.advanceTimersByTimeAsync(1000);
    expect(it.ended).toEqual(["quick"]);
  });

  it("gives up when the sandbox has gone, or stops answering", async () => {
    const watch = new PipelineWatch(1000);
    start(watch, "a", room([null]));
    await vi.advanceTimersByTimeAsync(1000);
    expect(watch.watches("ROOM01")).toBe(false);
    start(watch, "a", room([new Error("no")]));
    await vi.advanceTimersByTimeAsync(4000);
    expect(watch.watches("ROOM01")).toBe(true);
    await vi.advanceTimersByTimeAsync(1000);
    expect(watch.watches("ROOM01")).toBe(false);
  });
});
