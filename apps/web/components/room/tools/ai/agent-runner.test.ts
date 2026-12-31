import assert from "node:assert/strict";
import { test } from "node:test";

import { AI_LIMITS } from "@codechatter/contracts";
import { createFileAtPath, findByPath } from "@codechatter/workspace-model";
import * as Y from "yjs";

import { resultsMessage, testStep, type ActionStep } from "./agent-runner";

const run = (index: number): ActionStep => ({ index, action: { kind: "run", path: `a${index}.py` }, complete: true });

test("tests whose answer stops half-way have failed, rather than running for ever", async (t) => {
  const doc = new Y.Doc();
  createFileAtPath(doc, "sum.py", "print(sum(map(int, input().split())))\n", "u1");
  const one = new Y.Map(Object.entries({ id: "c1", input: "1 2", expected: "3" }));
  doc.getMap<Y.Array<Y.Map<string>>>("tests").set(findByPath(doc, "sum.py")!.id, Y.Array.from([one as Y.Map<string>]));
  const answer = (...rest: Array<Uint8Array | Error>) =>
    t.mock.method(globalThis, "fetch", async () =>
      new Response(new ReadableStream({
        pull(controller) {
          const next = rest.shift();
          if (next instanceof Error) controller.error(next);
          else if (next) controller.enqueue(next);
          else controller.close();
        },
      })),
    );
  const said = (event: object) => new TextEncoder().encode(`${JSON.stringify(event)}\n`);
  answer(said({ type: "case", index: 0, verdict: "passed", stdout: "3" }), new TypeError("network error"));
  assert.deepEqual(await testStep(doc, "ROOM22", "sum.py"), { state: "failed", note: "Tests for sum.py: the connection was lost before they finished" });
  answer(said({ type: "case", index: 0, verdict: "passed", stdout: "3" }), said({ type: "done", passed: 1, total: 1 }));
  assert.deepEqual(await testStep(doc, "ROOM22", "sum.py"), { state: "done", note: "Tests for sum.py: 1 of 1 passed" });
});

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
