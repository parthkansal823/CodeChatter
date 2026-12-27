import type { WhenBrokeEvent, WhenBrokeRunnerInput } from "@codechatter/contracts";
import { createFile, setFileText } from "@codechatter/workspace-model";
import { describe, expect, it, vi } from "vitest";
import * as Y from "yjs";

import type { BoxFile } from "./judge-box.js";
import { changesBetween, searchBreak } from "./when-broke-search.js";
import { PAUSE_MS } from "./when-broke.js";

const HOUR = 3600_000;

/** A room where main.py goes through these texts, one person's edit an hour. */
function room(texts: string[], who = (index: number) => `u${index}`): WhenBrokeRunnerInput {
  const doc = new Y.Doc();
  const id = createFile(doc, { name: "main.py", content: texts[0] });
  const base = Buffer.from(Y.encodeStateAsUpdate(doc)).toString("base64");
  const edits: WhenBrokeRunnerInput["edits"] = [];
  doc.on("update", (update: Uint8Array) => edits.push({ seq: edits.length + 1, at: HOUR * (edits.length + 1), userId: who(edits.length + 1), update: Buffer.from(update).toString("base64") }));
  for (const text of texts.slice(1)) setFileText(doc, id, text);
  return { command: "test", timeoutSeconds: 10, base, baseAt: 0, edits, names: { u3: "Asha" } };
}

async function search(input: WhenBrokeRunnerInput, judge: (text: string) => number, options: { now?: () => number; signal?: AbortSignal } = {}) {
  const said: WhenBrokeEvent[] = [];
  const close = vi.fn(async () => {});
  const run = vi.fn(async (files: BoxFile[]) => {
    const exitCode = judge(files.find((file) => file.path === "main.py")!.data.toString());
    return { outcome: exitCode === 0 ? ("pass" as const) : exitCode === 124 ? ("skip" as const) : ("fail" as const), exitCode, output: `exit ${exitCode}`, ms: 1 };
  });
  await searchBreak(input, { open: async () => ({ run, close }), blob: async () => null, signal: options.signal ?? new AbortController().signal, now: options.now }, (event) => said.push(event));
  expect(close).toHaveBeenCalledTimes(1);
  return { said, end: said.at(-1)!, run };
}

describe("searchBreak", () => {
  it("names who broke it, when, and what they changed", async () => {
    const { said, end } = await search(room(["ok", "ok 1", "ok 2", "bad 3", "bad 4"]), (text) => (text.startsWith("ok") ? 0 : 1));
    expect(said[0]).toEqual({ type: "started", versions: 5 });
    expect(end).toMatchObject({
      type: "found",
      good: { to: 2 * HOUR },
      bad: { from: 3 * HOUR, by: { id: "u3", name: "Asha" } },
      untried: 0,
      changes: [{ path: "main.py", before: { text: "ok 2" }, after: { text: "bad 3" } }],
      output: "exit 1",
    });
  });

  it("doesn't run the same files again, but checks both sides of the answer twice", async () => {
    const { run } = await search(room(["ok", "bad"]), (text) => (text === "ok" ? 0 : 1));
    expect(run).toHaveBeenCalledTimes(4);
    const same = await search(room(["ok", "bad", "ok", "bad", "ok", "bad", "ok", "bad"]), (text) => (text === "ok" ? 0 : 1));
    expect(same.run.mock.calls.length).toBeLessThanOrEqual(4);
  });

  it("counts versions between that couldn't be tried", async () => {
    const { end } = await search(room(["ok", "hang 1", "hang 2", "bad"]), (text) => (text === "ok" ? 0 : text === "bad" ? 1 : 124));
    expect(end).toMatchObject({ type: "found", untried: 2, bad: { by: { id: "u3" } } });
  });

  it("says when there's nothing to find", async () => {
    expect((await search(room(["ok", "ok 2"]), () => 0)).end).toMatchObject({ type: "not-found", reason: "works-now" });
    expect((await search(room(["a", "b"]), () => 1)).end).toMatchObject({ type: "not-found", reason: "always-failed", output: "exit 1" });
  });

  it("stops at the time limit and says so, and says nothing more to someone who left", async () => {
    let time = 0;
    const late = await search(room(["ok", "a", "b", "c", "bad"]), (text) => ((time += 6 * 60_000), text === "ok" ? 0 : 1), { now: () => time });
    expect(late.end).toMatchObject({ type: "not-found", reason: "out-of-time" });
    const gone = new AbortController();
    const left = await search(room(["ok", "bad"]), () => (gone.abort(), 1), { signal: gone.signal });
    expect(left.said.map((event) => event.type)).toEqual(["started", "trying"]);
    expect(left.run).toHaveBeenCalledTimes(1);
  });

  it("starts from the first edits when there's no checkpoint, and says when there are none", async () => {
    const doc = new Y.Doc();
    const edits: WhenBrokeRunnerInput["edits"] = [];
    doc.on("update", (update: Uint8Array) => edits.push({ seq: edits.length, at: edits.length * PAUSE_MS * 2, userId: "u3", update: Buffer.from(update).toString("base64") }));
    const id = createFile(doc, { name: "main.py", content: "ok" });
    setFileText(doc, id, "bad");
    const input = { command: "t", timeoutSeconds: 5, base: null, baseAt: null, edits, names: {} };
    expect((await search(input, (text) => (text === "ok" ? 0 : 1))).end).toMatchObject({ type: "found", bad: { by: { name: "Someone who has left" } } });
    const said: WhenBrokeEvent[] = [];
    await searchBreak({ ...input, edits: [] }, { open: () => Promise.reject(new Error("opened")), blob: async () => null, signal: new AbortController().signal }, (event) => said.push(event));
    expect(said).toEqual([{ type: "error", message: expect.stringContaining("no edits") as string }]);
  });
});

describe("changesBetween", () => {
  it("lists what's new, gone and different, and doesn't show binary or very long files", () => {
    const blob = (sha256: string) => ({ path: "a.png", blob: { sha256, size: 1, type: "image/png" } });
    expect(changesBetween([{ path: "gone", text: "x" }, { path: "same", text: "s" }, blob("1")], [{ path: "new", text: "y".repeat(200_000) }, { path: "same", text: "s" }, blob("2")])).toEqual([
      { path: "a.png", before: { note: "binary" }, after: { note: "binary" } },
      { path: "gone", before: { text: "x" }, after: null },
      { path: "new", before: null, after: { note: "too-long" } },
    ]);
  });
});
