import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { EVAL_LIMITS, traceGap, type AiTrace } from "@codechatter/contracts";
import * as Y from "yjs";

import { addCase, evalInput, readCases } from "./evals-model";
import { createPrompt, promptsOf, readColumns, readPromptText, renderedPrompt, type PromptText } from "./model";
import { addTest, answerPasses, placeFor, testNotes, turnsOf, valuesFor } from "./trace-to-test";

const user = (content: string) => ({ role: "user" as const, content });
const system = (content: string) => ({ role: "system" as const, content });
const prompt = (over: Partial<PromptText>): PromptText => ({ system: "", messages: [user("")], values: {}, ...over });
const turns = (said: string, told = "") => ({ system: told, messages: [user(said)] });
const values = (template: string, text: string, own: Record<string, string> = {}) => valuesFor(prompt({ messages: [user(template)], values: own }), turns(text));

describe("what a call said", () => {
  it("is a prompt when it ends with the user", () => {
    assert.deepEqual(turnsOf([system("Be brief."), user("Hi")]), { system: "Be brief.", messages: [user("Hi")] });
    assert.deepEqual(turnsOf([{ role: "developer", content: "" }, user("Hi")]), { system: "", messages: [user("Hi")] });
    assert.deepEqual(turnsOf([user("Hi"), { role: "assistant", content: "Yes?" }, user("Go")])?.messages.length, 3);
  });

  it("isn't one with a tool's result, a second system message, or nothing at the end", () => {
    assert.equal(turnsOf([user("Hi"), { role: "tool", content: "42" }, user("So?")]), null);
    assert.equal(turnsOf([user("Hi"), system("Be brief."), user("So?")]), null);
    assert.equal(turnsOf([user("Hi"), { role: "assistant", content: "Hello" }]), null);
    assert.equal(turnsOf([user("  ")]), null);
    assert.equal(turnsOf([]), null);
  });
});

describe("the values a call had", () => {
  it("are found between a prompt's own words", () => {
    assert.deepEqual(values("Capital of {{place}}, for {{who}}?", "Capital of France, for a child?"), { place: "France", who: "a child" });
    assert.deepEqual(values("{{question}}", "What's {{this}}?\nA line."), { question: "What's {{this}}?\nA line." });
    assert.deepEqual(values("No variables", "No variables"), {});
    assert.deepEqual(values("{{a}}.", "1.2.3."), { a: "1.2.3" });
  });

  it("aren't there when the words differ", () => {
    assert.equal(values("Capital of {{place}}?", "Capital of France"), null);
    assert.equal(values("Capital of {{place}}?", "The capital of France?"), null);
    assert.equal(values("Hello", "Hello there"), null);
    assert.equal(values("ab{{x}}b", "ab"), null);
    assert.equal(valuesFor(prompt({ system: "Be brief.", messages: [user("{{q}}")] }), turns("Hi", "Be long.")), null);
    assert.equal(valuesFor(prompt({ messages: [user("{{q}}"), user("{{r}}")] }), turns("Hi")), null);
  });

  it("aren't guessed: two variables together could be split anywhere", () => {
    assert.equal(values("{{a}}{{b}}", "xy"), null);
  });

  it("are the same wherever a variable is used", () => {
    assert.deepEqual(values("{{a}} and {{a}}", "x and x"), { a: "x" });
    assert.equal(values("{{a}} and {{a}}", "x and y"), null);
    assert.equal(valuesFor(prompt({ system: "For {{who}}", messages: [user("Hi {{who}}")] }), turns("Hi Bo", "For Al")), null);
  });

  it("can't be empty when the prompt would fill them in", () => {
    assert.deepEqual(values("Hi {{who}}!", "Hi !"), { who: "" });
    assert.equal(values("Hi {{who}}!", "Hi !", { who: "Al" }), null);
  });

  it("are found in one pass, however long the text", () => {
    const long = "ab ".repeat(5_000);
    const started = process.threadCpuUsage().user;
    assert.equal(values(Array.from({ length: 30 }, (_, index) => `{{v${index}}} `).join("") + "!", long), null);
    assert.ok((process.threadCpuUsage().user - started) / 1000 < 200);
  });
});

describe("where the test goes", () => {
  const make = () => {
    const doc = new Y.Doc();
    const id = createPrompt(doc, { name: "Capitals", system: "Be brief.", messages: [user("Capital of {{place}}?")], values: { place: "Spain" }, columns: [] });
    return { doc, id, node: promptsOf(doc).get(id)! };
  };
  const check = { type: "contains" as const, value: "Paris" };

  it("is the prompt that says the same, and it sends what the call did", () => {
    const { doc, id, node } = make();
    createPrompt(doc, { name: "Anything", system: "{{told}}", messages: [user("{{said}}")], columns: [] });
    const place = placeFor(doc, turns("Capital of France?", "Be brief."));
    assert.deepEqual(place, { kind: "prompt", id, name: "Capitals", values: { place: "France" }, full: false });
    assert.equal(addTest(doc, place, { name: "France", check }, "m"), id);
    assert.deepEqual(evalInput(node, { oneAtATime: false, grader: null }).cases.map(({ name, values: own, checks }) => ({ name, own, checks })), [{ name: "France", own: { place: "France" }, checks: [check] }]);
    assert.equal(readPromptText(node).values.place, "Spain");
  });

  it("is a new prompt when none does, and the next call like it goes there too", () => {
    const { doc } = make();
    const first = turns("My lamp is {{late}}.", "You answer for {{input}} shops. ".repeat(4));
    const place = placeFor(doc, first);
    assert.equal(place.kind, "new");
    const id = addTest(doc, place, { name: "Late", check }, "m");
    const node = promptsOf(doc).get(id)!;
    assert.deepEqual(renderedPrompt(readPromptText(node)), first);
    assert.equal(readPromptText(node).messages[0]!.content, "{{input2}}");
    assert.equal(readColumns(node)[0]!.model, "m");
    assert.ok(place.name.length <= 49 && place.name.endsWith("…"), place.name);
    const next = placeFor(doc, { ...first, messages: [user("Where is it?")] });
    assert.deepEqual(next.kind === "prompt" && [next.id, next.values], [id, { input2: "Where is it?" }]);
    assert.equal(readCases(node).length, 1);
  });

  it("says when that prompt has no room for another", () => {
    const { doc, node } = make();
    for (let index = 0; index < EVAL_LIMITS.cases; index++) addCase(node, `${index}`);
    const place = placeFor(doc, turns("Capital of France?", "Be brief."));
    assert.equal(place.kind === "prompt" && place.full, true);
  });
});

describe("the answer it got", () => {
  const trace = (output: string | null, over: Partial<AiTrace> = {}) => ({ output, status: "ok" as const, totalMs: 900, ...over });

  it("passes or fails a check that can be told from the text", () => {
    assert.equal(answerPasses(trace("It's Paris."), "contains", "Paris"), true);
    assert.equal(answerPasses(trace("It's Paris."), "contains", "paris"), false);
    assert.equal(answerPasses(trace("It's Paris."), "icontains", "paris"), true);
    assert.equal(answerPasses(trace("It's Paris."), "not-contains", "Paris"), false);
    assert.equal(answerPasses(trace("Paris"), "equals", " Paris "), true);
    assert.equal(answerPasses(trace("{"), "is-json", ""), false);
    assert.equal(answerPasses(trace("{}"), "is-json", ""), true);
    assert.equal(answerPasses(trace("x"), "latency", "500"), false);
    assert.equal(answerPasses(trace(null, { status: "error" }), "latency", "1000"), true);
  });

  it("isn't judged when it can't be", () => {
    assert.equal(answerPasses(trace("x"), "llm-rubric", "It's polite"), null);
    assert.equal(answerPasses(trace("x"), "regex", "(x+)+$"), null);
    assert.equal(answerPasses(trace("x"), "contains", " "), null);
    assert.equal(answerPasses(trace("x"), "contains", "{{place}}"), null);
    assert.equal(answerPasses(trace(`a${traceGap(1234)}b`), "contains", "a"), null);
    assert.equal(answerPasses(trace("Par", { status: "cut" }), "contains", "Paris"), null);
    assert.equal(answerPasses(trace("x"), "latency", "soon"), null);
  });
});

it("says what to know first", () => {
  const about = (over: Partial<AiTrace>) => testNotes({ source: "prompt", input: [user("Hi")], output: "Hello", status: "ok", ...over });
  assert.deepEqual(about({}), []);
  assert.match(about({ source: "chat" })[0]!, /Only you.*Everyone in the room/);
  assert.match(about({ source: "gateway" })[0]!, /can't run code here/);
  assert.match(about({ input: [user(`a${traceGap(5)}b`)] })[0]!, /gap in it/);
  assert.match(about({ input: Array(20).fill(user("Hi")) })[0]!, /start in the middle/);
  assert.match(about({ input: [user("key HIDDEN_SECRET_0A1B2C3D")] })[0]!, /secret/);
  assert.match(about({ output: "" })[0]!, /tool/);
  assert.deepEqual(about({ output: null, status: "error" }), []);
});
