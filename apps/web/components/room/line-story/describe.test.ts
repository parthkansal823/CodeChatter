import assert from "node:assert/strict";
import { test } from "node:test";

import type { LineStoryMoment } from "@codechatter/contracts";

import { questionFor, wholeText, wordsIn, writerOf, wroteWhat, type AskedLines } from "./describe";

const text = "def add(a, b):\n    return a - b\n\nprint(add(1, 2))";
// The first line and "    return a " by one client, "-" by another, the rest by the first.
const asked: AskedLines = { path: "src/calc.py", fromLine: 4, toLine: 7, text, ranges: [[1, 0, 28], [2, 0, 1], [1, 28, text.length - 29]] };

test("says which lines were written whole, and what was written on the others", () => {
  assert.equal(text[28 - 2], "a");
  const first = wroteWhat(asked, [[0, 0, 28], [2, 0, text.length - 29]]);
  assert.deepEqual(first, { whole: [[4, 4], [7, 7]], parts: [{ line: 5, texts: ["return a", "b"] }], spacing: false });
  assert.deepEqual(wroteWhat(asked, [[1, 0, 1]]), { whole: [], parts: [{ line: 5, texts: ["-"] }], spacing: false });
});

test("a line's indent by someone else doesn't take the line away, and spacing alone is said to be that", () => {
  const one: AskedLines = { path: "a.py", fromLine: 1, toLine: 2, text: "    go()\nstop()", ranges: [[1, 0, 4], [2, 0, 11]] };
  assert.deepEqual(wroteWhat(one, [[1, 0, 11]]), { whole: [[1, 2]], parts: [], spacing: false });
  assert.deepEqual(wroteWhat(one, [[0, 0, 4]]), { whole: [], parts: [], spacing: true });
});

test("puts the lines in words", () => {
  const span = { fromLine: 3, toLine: 9 };
  assert.equal(wholeText([[3, 9]], span), "Wrote all of it");
  assert.equal(wholeText([[3, 3]], { fromLine: 3, toLine: 3 }), "Wrote this line");
  assert.equal(wholeText([[4, 4]], span), "Wrote line 4");
  assert.equal(wholeText([[4, 6]], span), "Wrote lines 4–6");
  assert.equal(wholeText([[3, 3], [5, 6], [9, 9]], span), "Wrote lines 3, 5–6 and 9");
  assert.equal(wholeText([], span), "");
});

test("looks for the file's name and the names in the code, not a language's own words", () => {
  assert.deepEqual(wordsIn("src/calc.py", "def parse_date(value):\n    return self.zone or None"), ["calc.py", "parse_date", "zone"]);
  assert.equal(wordsIn("a.ts", Array.from({ length: 40 }, (_, i) => `name${i}`).join(" ")).length, 12);
  assert.deepEqual(wordsIn("x", "a = 1"), []);
});

const moment = (over: Partial<LineStoryMoment>): LineStoryMoment => ({ kind: "person", by: { id: "1", name: "Asha", image: null }, from: 1, to: 2, withAi: false, wrote: [], before: null, chat: [], ...over });

test("names who wrote it, when nobody did too", () => {
  assert.deepEqual(
    [moment({}), moment({ by: null }), moment({ kind: "start", by: null }), moment({ kind: "program", by: null })].map(writerOf),
    ["Asha", "A deleted account", "Here from the start", "A program in the sandbox"],
  );
});

test("asks the AI with what's known, and never with more than fits", () => {
  const chat = [{ id: "m", by: "Ben", at: 3, text: "let's\nsubtract", about: true }];
  const story = { moments: [moment({ kind: "start", by: null, wrote: [[0, 0, 28]] }), moment({ withAi: true, wrote: [[1, 0, 1]], chat })], omitted: 0, commit: null };
  const question = questionFor(asked, story, [{ by: "Cara", text: "is this right?" }], (at) => `t${at}`);
  assert.match(question, /lines 4–7 of src\/calc\.py/);
  assert.match(question, /From the start of the project: wrote line 4, wrote `return a` on line 5/);
  assert.match(question, /t1, Asha \(accepting an AI's change\): wrote `-` on line 5/);
  assert.match(question, /Ben at t3: "let's subtract"/);
  assert.match(question, /by Cara: "is this right\?"/);
  const long = questionFor(asked, { ...story, moments: Array.from({ length: 20 }, () => moment({ chat: Array.from({ length: 6 }, () => ({ ...chat[0]!, text: "x".repeat(280) })) })) }, [], String);
  assert.ok(long.length <= 3500 && long.endsWith("what you're guessing."), String(long.length));
});
