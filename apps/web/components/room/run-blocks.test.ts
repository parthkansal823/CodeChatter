import assert from "node:assert/strict";
import { test } from "node:test";
import type { RunExit, RunInfo } from "@codechatter/contracts";

import { BlockRuns, endedAs, printedLines } from "./run-blocks";

const block = { page: "page-0001", id: "b1" };
const run = (id: string, of: RunInfo["block"] | null = block): RunInfo => ({ id, roomId: "TEAM22", path: "snippet.py", command: "python3 snippet.py", startedBy: { id: "u", name: "Ada" }, startedAt: "", ...(of && { block: of }) });
const exit = (runId: string, over: Partial<RunExit> = {}): RunExit => ({ runId, code: 0, reason: "exit", durationMs: 1200, ...over });

test("a block shows its own run's output and how it ended", () => {
  const runs = new BlockRuns();
  let changes = 0;
  const stop = runs.subscribe(() => (changes += 1));
  runs.begin(run("r1"), "", null);
  runs.print(run("r1"), "one\n");
  runs.print(run("r1"), "two\n");
  runs.end(run("r1"), exit("r1"));
  assert.deepEqual(runs.get(block), { run: run("r1"), output: "one\ntwo\n", exit: exit("r1") });
  assert.equal(changes, 4);
  stop();
  runs.clear(block);
  assert.equal(changes, 4);
  assert.equal(runs.get(block), null);
});

test("a file's run, another block's and a late line change nothing here", () => {
  const runs = new BlockRuns();
  runs.begin(run("r1"), "old", exit("r1"));
  const before = runs.get(block);
  runs.begin(run("r2", null), "", null);
  runs.print(run("r2", null), "a file's");
  runs.begin(run("r3", { page: "page-0002", id: "b1" }), "other page", null);
  runs.print(run("r0"), "late");
  assert.equal(runs.get(block), before);
});

test("a run that never said it ended goes when the next begins, and output is kept to its end", () => {
  const runs = new BlockRuns();
  runs.begin(run("r1"), "x", null);
  runs.begin(run("r2", null), "", null);
  assert.equal(runs.get(block), null);
  runs.begin(run("r3"), "a".repeat(70_000), null);
  runs.print(run("r3"), "end");
  assert.equal(runs.get(block)!.output.length, 64 * 1024);
  assert.ok(runs.get(block)!.output.endsWith("aend"));
});

test("a terminal's text reads as lines", () => {
  assert.equal(printedLines("a\r\nb\r\n"), "a\nb");
  assert.equal(printedLines("10%\r50%\r100%\r\ndone\r\n"), "100%\ndone");
  assert.equal(printedLines("still going\r"), "still going");
});

test("how it ended", () => {
  assert.deepEqual(endedAs(exit("r")), { text: "Finished in 1.2 s", ok: true });
  assert.deepEqual(endedAs(exit("r", { code: 3, durationMs: 40 })), { text: "Exited with code 3 after 40 ms", ok: false });
  assert.equal(endedAs(exit("r", { reason: "error", message: "The sandbox is full." })).text, "The sandbox is full.");
});
