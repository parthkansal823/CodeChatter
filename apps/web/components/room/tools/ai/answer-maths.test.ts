import assert from "node:assert/strict";
import { test } from "node:test";

import { MATHS_CLOSE, MATHS_OPEN } from "@codechatter/workspace-model/docs/maths";

import { answerMaths } from "./answer-maths";

const span = (tex: string) => `\`${MATHS_OPEN}${tex}${MATHS_CLOSE}\``;

test("an answer without a formula is left as it is", () => {
  for (const text of ["Use `run()`.\n\n```js\nconst a = [1];\n```", "[a link](https://a.example) and an array[0]", "Escape them as \\( and \\).", "Either \\(, \\) or \\[ or \\].", "It costs $5 or $10."]) assert.equal(answerMaths(text), text);
});

test("both ways of writing one in a line become formulas", () => {
  assert.equal(answerMaths("so $a_1$ and \\(b_2\\)."), `so ${span("a_1")} and ${span("b_2")}.`);
  assert.equal(answerMaths("\\( \\frac{a}{b} \\) and \\(f(x)\\)"), `${span("\\frac{a}{b}")} and ${span("f(x)")}`);
  assert.equal(answerMaths("where \\[ x^2 \\] is"), `where ${span("x^2")} is`);
  assert.equal(answerMaths("\\(a`b\\)"), `\`\`${MATHS_OPEN}a\`b${MATHS_CLOSE}\`\``);
});

test("one on its own is a block, over one line or more", () => {
  const block = "```math\nx^2\n```";
  for (const text of ["\\[ x^2 \\]", "\\[\nx^2\n\\]", "\\[x^2\n\\]", "\\[\nx^2 \\]", "$$\nx^2\n$$"]) assert.equal(answerMaths(text), block, text);
  assert.equal(answerMaths("So:\n\\[\na \\\\[4pt]\nb\n\\].\nThen"), "So:\n```math\na \\\\[4pt]\nb\n```\nThen");
});

test("inside a list and a quote it stays there", () => {
  assert.equal(answerMaths("- \\[\n  x\n  \\]"), "- ```math\n  x\n  ```");
  assert.equal(answerMaths("> \\[\n> x\n> \\]"), "> ```math\n> x\n> ```");
  assert.equal(answerMaths("1. Area: \\(\\pi r^2\\)"), `1. Area: ${span("\\pi r^2")}`);
});

test("code stays code", () => {
  for (const text of ["```js\n/\\(a\\)/ + `$x$`\n```", "~~~\n\\[\nx\n\\]\n~~~", "Match `\\(a\\)` and ``\\[`b\\]``."]) assert.equal(answerMaths(text), text);
  assert.equal(answerMaths("```sh\n\\(a\\)\n```\nand \\(a\\)"), `\`\`\`sh\n\\(a\\)\n\`\`\`\nand ${span("a")}`);
});

test("one that's still being written waits, and takes nothing after it", () => {
  for (const text of ["So \\(a + ", "So:\n\\[\n\\frac{a}{b", "$$\n\\frac{a}{b"]) assert.equal(answerMaths(text), text);
  assert.equal(answerMaths("\\[\na\n\nText \\(b\\)\n\\]"), `\\[\na\n\nText ${span("b")}\n\\]`);
});

test("a very long answer doesn't take long", () => {
  const start = process.threadCpuUsage().user;
  answerMaths(`${"\\( ".repeat(4000)}\n${"\\[\n".repeat(4000)}${"`".repeat(4000)}`);
  assert.ok((process.threadCpuUsage().user - start) / 1000 < 1000, `${(process.threadCpuUsage().user - start) / 1000} ms`);
});
