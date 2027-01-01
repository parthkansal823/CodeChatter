import { cellId, cellOutputs, cellsOf, createFileAtPath, ensureNotebook, insertCell, kernelOf, notebooks, seedFiles, type NotebookOutput } from "@codechatter/workspace-model";
import { PassThrough, type Writable } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";

import { NotebookKernels } from "./notebooks.js";
import type { RoomSandbox } from "./sandbox.js";

/** A room's document with a notebook, and a kernel driver whose lines the test writes. */
function room() {
  const doc = new Y.Doc();
  seedFiles(doc, []);
  const fileId = createFileAtPath(doc, "nb.ipynb", "", null);
  const nb = ensureNotebook(doc, fileId);
  const cell = insertCell(nb, 0, "code", "1");
  let out: Writable | null = null;
  const stream = new PassThrough();
  const sandbox = { exec: async () => ({ stream, demux: (stdout: Writable) => (out = stdout), exitCode: async () => 0, resize: async () => {} }) };
  const kernels = new NotebookKernels(sandbox as unknown as RoomSandbox, doc, Promise.resolve());
  const say = (message: unknown) => out!.write(`${JSON.stringify(message)}\n`);
  /** The cell is running, and what comes next is up to the test. */
  const running = async () => {
    const run = kernels.run(fileId, [cell]);
    await vi.waitFor(() => expect(out).not.toBeNull());
    say({ type: "ready" });
    await run;
    await vi.waitFor(() => expect(kernelOf(nb).running).toBe(cell));
  };
  const outputs = () => cellOutputs(cellsOf(nb).toArray().find((one) => cellId(one) === cell)!).toArray();
  const text = () => outputs().map((one) => (one.output_type === "stream" ? one.text : "")).join("");
  return { doc, nb, cell, kernels, say, write: (bytes: string | Buffer) => out!.write(bytes), running, outputs, text };
}

describe("a notebook that isn't one", () => {
  const thrown: unknown[] = [];
  const note = (error: unknown) => void thrown.push(error);
  let before: NodeJS.UncaughtExceptionListener[] = [];
  beforeEach(() => {
    thrown.length = 0;
    before = process.listeners("uncaughtException");
    process.removeAllListeners("uncaughtException");
    process.on("uncaughtException", note);
  });
  afterEach(() => {
    process.removeAllListeners("uncaughtException");
    for (const listener of before) process.on("uncaughtException", listener);
  });

  it("doesn't end the runner, whatever someone's own program wrote in the document, and the others are kept up", async () => {
    const { doc, nb } = room();
    const odd = createFileAtPath(doc, "a-odd.ipynb", "", null);
    const cells = new Y.Map<unknown>();
    cells.set("cells", new Y.Array<unknown>());
    doc.transact(() => {
      (notebooks(doc) as Y.Map<unknown>).set(odd, "not a notebook");
      (notebooks(doc) as Y.Map<unknown>).set("half", cells);
      (cells.get("cells") as Y.Array<unknown>).push(["not a cell", 3]);
    });
    insertCell(nb, 0, "code", "kept = 'up'");
    const file = doc.getMap<Y.Text>("contents").get([...notebooks(doc).keys()].find((id) => notebooks(doc).get(id) === nb)!)!;
    await vi.waitFor(() => expect(file.toString()).toContain("kept = 'up'"), { timeout: 3000 });
    expect(thrown).toEqual([]);
  });

  it("nor does what a program says in its kernel's place", async () => {
    const { cell, say, running, text } = room();
    await running();
    for (const output of [null, { output_type: "stream", name: "stdout" }, { output_type: "display_data", data: null, metadata: {} }, { output_type: "stream", name: "stdout", text: 5 }]) say({ type: "output", id: cell, output });
    for (const line of [null, 5, "ready"]) say(line);
    say({ type: "output", id: cell, output: { output_type: "stream", name: "stdout", text: "still here" } });
    await vi.waitFor(() => expect(text()).toContain("still here"));
    expect(thrown).toEqual([]);
  });
});

describe("a cell that says a lot", () => {
  it("is cut, not kept in memory until it ends", async () => {
    const { cell, say, write, running, text } = room();
    await running();
    const started = process.threadCpuUsage().user;
    const part = Buffer.alloc(64 * 1024, "x");
    write(`{"type":"output","id":"${cell}","output":{"output_type":"stream","name":"stdout","text":"`);
    for (let i = 0; i < 1600; i++) write(part);
    write('"}}\n');
    say({ type: "output", id: cell, output: { output_type: "stream", name: "stdout", text: "after" } });
    await vi.waitFor(() => expect(text()).toContain("after"), { timeout: 5000 });
    expect(text()).toMatch(/too long to show/);
    expect((process.threadCpuUsage().user - started) / 1000).toBeLessThan(4000);
  });

  it("goes into the document a few times a second, however often it prints", async () => {
    const { doc, cell, say, running, text } = room();
    await running();
    let sent = 0;
    doc.on("update", (update: Uint8Array) => (sent += update.byteLength));
    let all = "";
    for (let i = 0; i < 3000; i++) {
      const line = `line ${i}\n`;
      all += line;
      say({ type: "output", id: cell, output: { output_type: "stream", name: "stdout", text: line } satisfies NotebookOutput });
    }
    say({ type: "done", id: cell, status: "ok", count: 1 });
    await vi.waitFor(() => expect(text()).toBe(all), { timeout: 5000 });
    expect(sent).toBeLessThan(1_000_000);
  });
});
