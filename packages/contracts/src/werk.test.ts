import { describe, expect, it } from "vitest";

import { readWerkLine, WERK_LIMITS, WerkInput, werkPrompt } from "./werk.js";

const line = (value: unknown) => JSON.stringify(value);

describe("reading Werk's events", () => {
  it("passes on what it says, and drops what has nothing to show", () => {
    expect(readWerkLine(line({ type: "assistant.delta", text: "Hello" }))).toEqual({ type: "text", text: "Hello" });
    for (const nothing of ["", "not json", "null", "[]", line({ type: "context.updated" }), line({ type: "assistant.delta", text: "" }), line({ type: "tool.started", callId: "c1", tool: "run_script" })]) expect(readWerkLine(nothing)).toBeNull();
  });

  it("names a step once its input is known", () => {
    expect(readWerkLine(line({ type: "tool.started", callId: "c1", tool: "run_script", input: { title: "Read the tests", code: "…" } }))).toEqual({ type: "step", id: "c1", title: "Read the tests" });
    expect(readWerkLine(line({ type: "tool.started", callId: "c2", tool: "spawn_agent", input: {} }))).toEqual({ type: "step", id: "c2", title: "spawn agent" });
  });

  it("says what a step did, with commands' output and the files changed, each once", () => {
    const event = {
      type: "tool.finished", callId: "c2", ok: true, summary: "Change them (3 calls, 41ms)",
      fileEdits: [{ kind: "edit", path: "a.txt" }, { kind: "edit", path: "./a.txt" }, { kind: "write", path: "new/b.py", lines: 1 }],
      scriptSteps: [{ tool: "read_file", subject: "a.txt", status: "ok", output: "secret text" }, { tool: "run_command", subject: "npm test", status: "ok", exitCode: 1, output: "1 failed\n" }, { tool: "new_tool", status: "ok" }],
    };
    expect(readWerkLine(line(event))).toEqual({
      type: "step-done", id: "c2", title: "Change them", ok: true,
      actions: [{ kind: "read", subject: "a.txt", ok: true }, { kind: "run", subject: "npm test", ok: false, output: "1 failed" }, { kind: "other", subject: "new_tool", ok: true }],
      files: [{ path: "a.txt", how: "edited" }, { path: "new/b.py", how: "written" }],
    });
  });

  it("gives a failed step's reason without the wrapping", () => {
    const event = readWerkLine(line({ type: "tool.finished", callId: "c3", ok: false, summary: "run_script failed (Fails): Error: boom (at line 1:7)" }));
    expect(event).toMatchObject({ type: "step-done", ok: false, problem: "boom (at line 1:7)", actions: [], files: [] });
    const denied = readWerkLine(line({ type: "tool.finished", callId: "c4", ok: false, summary: 'run_script failed (Edit): The "read-only" approval policy does not allow this action.' }));
    expect(denied).toMatchObject({ problem: "It may only look, so this wasn't done." });
  });

  it("ends with the answer, or with why there isn't one", () => {
    expect(readWerkLine(line({ type: "cli.result", status: "completed", text: "Done.", usage: { inputTokens: 400, outputTokens: 40 }, durationMs: 12 }))).toEqual({ type: "done", answer: "Done.", ms: 12 });
    expect(readWerkLine(line({ type: "cli.result", status: "failed", error: { message: "AI help is off." } }))).toEqual({ type: "error", message: "Werk couldn't finish: AI help is off." });
    expect(readWerkLine(line({ type: "cli.result", status: "failed", error: "Reached the step limit" }))).toMatchObject({ message: expect.stringContaining(`${WERK_LIMITS.steps} steps`) });
    expect(readWerkLine(line({ type: "cli.result", status: "failed", error: null }))).toEqual({ type: "error", message: "Werk stopped before it finished. Try again." });
  });

  it("keeps long output short", () => {
    const event = readWerkLine(line({ type: "tool.finished", callId: "c", ok: true, summary: "x", scriptSteps: [{ tool: "run_command", subject: "yes", status: "ok", output: "y".repeat(50_000) }] }));
    expect(event?.type === "step-done" && event.actions[0]!.output!.length).toBe(WERK_LIMITS.outputChars + 1);
  });
});

describe("what's sent to it", () => {
  it("only looks unless it's told it may change things", () => {
    expect(WerkInput.parse({ task: " Explain this " })).toEqual({ task: "Explain this", mode: "look", earlier: [] });
    expect(WerkInput.safeParse({ task: "  " }).success).toBe(false);
    expect(WerkInput.safeParse({ task: "x", mode: "yolo" }).success).toBe(false);
  });

  it("puts what was said before ahead of the task", () => {
    expect(werkPrompt({ task: "Go", earlier: [] })).toBe("Go");
    const prompt = werkPrompt({ task: "Now fix it", earlier: [{ task: "What's wrong?", answer: "A typo." }] });
    expect(prompt.indexOf("A typo.")).toBeLessThan(prompt.indexOf("Now fix it"));
    expect(prompt.endsWith("Now fix it")).toBe(true);
  });
});
