import assert from "node:assert/strict";
import { test } from "node:test";

import type { WerkEvent } from "@codechatter/contracts";

import { applyEvent, earlierOf, filesChanged, newTurn, stopTurn, type WerkTurn } from "./turns";

const play = (...events: WerkEvent[]): WerkTurn => events.reduce(applyEvent, newTurn("t1", "Fix it", "change"));

test("what it says arrives in pieces and reads as one, with its steps in between", () => {
  const turn = play({ type: "text", text: "Let me " }, { type: "text", text: "look." }, { type: "step", id: "a", title: "Read" }, { type: "beat" }, { type: "text", text: "Now" });
  assert.deepEqual(turn.parts.map((part) => (part.kind === "text" ? part.text : `${part.title}:${part.state}`)), ["Let me look.", "Read:working", "Now"]);
});

test("a finished step replaces the one that was working", () => {
  const turn = play({ type: "step", id: "a", title: "Change a.txt" }, { type: "step-done", id: "a", title: "", ok: true, actions: [], files: [{ path: "a.txt", how: "edited" }] });
  assert.equal(turn.parts.length, 1);
  assert.deepEqual(turn.parts[0], { kind: "step", id: "a", title: "Change a.txt", state: "ok", actions: [], files: [{ path: "a.txt", how: "edited" }] });
});

test("a failed step keeps its name and says why", () => {
  const turn = play({ type: "step", id: "a", title: "Run the tests" }, { type: "step-done", id: "a", title: "run_script failed", ok: false, problem: "boom", actions: [], files: [] });
  assert.deepEqual(turn.parts[0], { kind: "step", id: "a", title: "Run the tests", state: "failed", problem: "boom", actions: [], files: [] });
});

test("the answer isn't said twice", () => {
  const turn = play({ type: "text", text: "Done.\n" }, { type: "done", answer: "Done.", ms: 5 });
  assert.deepEqual([turn.parts.length, turn.answer, turn.state, turn.ms], [0, "Done.", "done", 5]);
});

test("nothing keeps spinning after a stop or a failure", () => {
  const working = play({ type: "step", id: "a", title: "Wait" });
  for (const ended of [stopTurn(working), applyEvent(working, { type: "error", message: "Gone" })]) assert.equal(ended.parts[0]!.kind === "step" && ended.parts[0]!.state, "failed");
});

test("files changed are listed once", () => {
  const files = [{ path: "a", how: "edited" as const }, { path: "b", how: "written" as const }];
  const turn = play({ type: "step-done", id: "1", title: "", ok: true, actions: [], files }, { type: "step-done", id: "2", title: "", ok: true, actions: [], files: files.slice(0, 1) });
  assert.deepEqual(filesChanged(turn), ["a", "b"]);
});

test("a new run hears only of the last few that were answered", () => {
  const done = (n: number): WerkTurn => ({ ...newTurn(`t${n}`, `task ${n}`, "look"), state: "done", answer: "x".repeat(10_000) });
  const earlier = earlierOf([...Array.from({ length: 9 }, (_, n) => done(n)), stopTurn(newTurn("s", "stopped", "look"))]);
  assert.deepEqual(earlier.map((turn) => turn.task), ["task 3", "task 4", "task 5", "task 6", "task 7", "task 8"]);
  assert.equal(earlier[0]!.answer.length, 6_000);
});
