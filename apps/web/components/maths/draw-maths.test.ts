import assert from "node:assert/strict";
import { test } from "node:test";

import { drawMaths } from "./draw-maths";

/** What it draws, without the LaTeX that MathML keeps as text. */
const html = (tex: string, block = false) => {
  const drawn = drawMaths(tex, block);
  assert.ok("html" in drawn, "problem" in drawn ? drawn.problem : "");
  return drawn.html.replace(/<annotation.*?<\/annotation>/s, "");
};
const problem = (tex: string) => {
  const drawn = drawMaths(tex, true);
  assert.ok("problem" in drawn, "it was drawn");
  return drawn.problem;
};

test("a formula is drawn, with MathML for screen readers", () => {
  const drawn = html("\\frac{a_1}{b^2}");
  assert.match(drawn, /<math[ >]/);
  assert.match(drawn, /<mfrac>/);
  assert.match(drawn, /class="katex-html" aria-hidden="true"/);
  assert.doesNotMatch(drawn, /katex-display/);
  assert.match(html("x", true), /katex-display/);
});

test("a formula can't add a link, a picture, a class or an address", () => {
  for (const [command, rest] of [["\\href", "{javascript:alert(1)}{x}"], ["\\url", "{https://a.example}"], ["\\includegraphics", "{https://a.example/x.png}"], ["\\htmlClass", "{fixed}{x}"], ["\\htmlStyle", "{position:fixed}{x}"], ["\\htmlData", "{a=b}{x}"]])
    assert.equal(problem(`x + ${command}${rest}`), `${command} isn't a command that can be drawn here.`);
  for (const tex of ["<img src=x onerror=alert(1)>", "\\text{<script>alert(1)</script>}"]) assert.doesNotMatch(html(tex), /<(img|script)/i);
});

test("a size is held to 20 em", () => {
  assert.doesNotMatch(html("\\rule{900em}{900em}"), /900em/);
});

test("mistakes are said in plain words", () => {
  assert.equal(problem("\\frac{a"), "It ends too early: a } is missing.");
  assert.equal(problem("\\left( x"), "It ends too early: \\right is missing.");
  assert.equal(problem("\\nope{x}"), "\\nope isn't a command that can be drawn here.");
  assert.equal(problem("a & b"), "& doesn't belong here.");
  assert.equal(problem("\\begin{matrix} a"), "It ends too early: \\end is missing.");
  assert.equal(problem("x^2^3"), "Two powers (^) in a row: put braces around one of them.");
  assert.equal(problem("$x$"), "Leave out the $ signs: it's a formula already.");
});

test("one that never ends, or is far too long, stops", () => {
  assert.equal(problem("\\def\\a{\\a\\a}\\a"), "A command in it never ends.");
  assert.equal(problem("x+".repeat(6000)), "It's too long to draw.");
});

test("one formula's commands aren't the next one's", () => {
  html("\\gdef\\mine{x}\\mine");
  assert.equal(problem("\\mine"), "\\mine isn't a command that can be drawn here.");
});
