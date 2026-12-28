import assert from "node:assert/strict";
import { test } from "node:test";

import { AI_LIMITS } from "@codechatter/contracts";

import { resultsMessage, type ActionStep } from "./agent-runner";

const run = (index: number): ActionStep => ({ index, action: { kind: "run", path: `a${index}.py` }, complete: true });

test("says what happened to each step, between tags with a mark", () => {
  const text = resultsMessage([run(0), run(1), run(2)], { 0: { state: "done", note: "Ran a0.py: exit code 0", detail: "hi" }, 1: { state: "skipped" }, 2: { state: "skipped", auto: true, note: "Not run." } }, "0123abcd");
  assert.equal(text, '<results mark="0123abcd">\nrun a0.py: Ran a0.py: exit code 0\n<output mark="0123abcd">\nhi\n</output mark="0123abcd">\nrun a1.py: skipped by the person\nrun a2.py: skipped. Not run.\n</results mark="0123abcd">');
});

test("the mark is new each time, so a program can't print it", () => {
  const mark = () => /^<results mark="([0-9a-f]{8})">/.exec(resultsMessage([run(0)], {}))![1];
  assert.notEqual(mark(), mark());
});

test("fits a message by cutting what was printed, never the tags, and keeps its end", () => {
  const detail = `${"x".repeat(9000)}\nthe end`;
  const text = resultsMessage([run(0), run(1), run(2)], Object.fromEntries([0, 1, 2].map((i) => [i, { state: "done" as const, note: `Ran a${i}.py`, detail }])), "0123abcd");
  assert.ok(text.length <= AI_LIMITS.messageChars - 500);
  assert.equal(text.match(/the end\n<\/output mark="0123abcd">/g)?.length, 3);
  assert.ok(text.endsWith('</results mark="0123abcd">'));
  const many = Array.from({ length: 400 }, (_, i) => run(i));
  const cut = resultsMessage(many, Object.fromEntries(many.map(({ index }) => [index, { state: "done" as const, note: "Ran it with a note of some length", detail: "x" }])), "0123abcd");
  assert.ok(cut.length <= AI_LIMITS.messageChars && cut.endsWith('(results trimmed)\n</results mark="0123abcd">'));
});
