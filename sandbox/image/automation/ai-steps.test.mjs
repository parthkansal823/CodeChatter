// n8n's AI chains as built-in steps (ai-steps.mjs), with a stand-in model: node --test sandbox/image/automation/ai-steps.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";

import { askForJson, attributesOf, chunksOf, classify, extract, jsonIn, listOf, sentiment, summarize } from "./ai-steps.mjs";

/** A stand-in model: gives these answers in turn, and keeps what it was asked. */
const standIn = (...answers) => {
  const asked = [];
  const chat = async (messages) => {
    asked.push(messages);
    const next = answers.shift();
    return { text: typeof next === "function" ? next(messages) : next, model: "stand-in" };
  };
  return { chat, asked };
};

test("JSON read from an answer: fenced, whole, or the first object in words", () => {
  assert.deepEqual(jsonIn('```json\n{"a": 1}\n```'), { a: 1 });
  assert.deepEqual(jsonIn('{"a": 2}'), { a: 2 });
  assert.deepEqual(jsonIn('Here it is: {"a": 3} hope that helps'), { a: 3 });
  assert.throws(() => jsonIn("no json here"), /isn't JSON/);
  assert.deepEqual(listOf("bug: something broken\nfeature"), [{ name: "bug", description: "something broken" }, { name: "feature" }]);
  assert.deepEqual(attributesOf("amount (number, required): in rupees\nnote\ndue (Date): when: at the latest").map(({ name, type, required, description }) => [name, type, required, description]), [["amount", "number", true, "in rupees"], ["note", "string", false, ""], ["due", "date", false, "when: at the latest"]]);
  assert.deepEqual(listOf("billing (old): before 2020")[0], { name: "billing (old)", description: "before 2020" });
});

test("asked once more, saying what was wrong; twice wrong fails", async () => {
  const { chat, asked } = standIn("not json", '{"ok": true}');
  const { value } = await askForJson(chat, [{ role: "user", content: "hi" }], (got) => (got.ok ? null : "ok should be true."));
  assert.deepEqual(value, { ok: true });
  assert.match(asked[1].at(-1).content, /isn't JSON/);
  const twice = standIn('{"ok": false}', '{"ok": false}');
  await assert.rejects(askForJson(twice.chat, [{ role: "user", content: "hi" }], (got) => (got.ok ? null : "ok should be true.")), /didn't fit, twice: ok should be true/);
});

test("Information Extractor: each attribute as its type, a required one missing asked again", async () => {
  const attributes = [
    { name: "customer", type: "string", required: true },
    { name: "amount", type: "number" },
    { name: "urgent", type: "boolean" },
    { name: "due", type: "date" },
    { name: "items", type: "list" },
  ];
  const { chat, asked } = standIn('{"amount": "1,250"}', '{"customer": "Asha", "amount": "1,250", "urgent": "yes", "due": "2026-12-01", "items": ["keyboard", "mouse"], "extra": 1}');
  const out = await extract(chat, { text: "Asha needs a keyboard and a mouse by 1 Dec, ₹1,250, urgent.", attributes });
  assert.deepEqual(out.output, { customer: "Asha", amount: 1250, urgent: true, due: "2026-12-01", items: ["keyboard", "mouse"] });
  assert.match(asked[1].at(-1).content, /customer is required/);
  assert.match(asked[0][0].content, /customer \(string, required\)/);
  assert.throws(() => attributesOf("[]"), /Say what to extract/);
  assert.throws(() => attributesOf([{ name: "two words" }]), /isn't a name/);
  await assert.rejects(extract(chat, { text: "  ", attributes }), /Text is empty/);
});

test("Text Classifier: one category, several when allowed, the fallback, and one that isn't asked again", async () => {
  const categories = "bug: something broken\nfeature: something new\nquestion";
  const one = standIn('{"categories": ["Bug"], "reason": "a crash"}');
  assert.deepEqual(await classify(one.chat, { text: "It crashes", categories }), { category: "bug", categories: ["bug"], reason: "a crash", model: "stand-in" });
  const several = standIn('{"categories": ["bug", "question"]}');
  assert.deepEqual((await classify(several.chat, { text: "Why does it crash?", categories, multiple: true })).categories, ["bug", "question"]);
  const wrong = standIn('{"categories": ["spam"]}', '{"categories": ["other"]}');
  assert.equal((await classify(wrong.chat, { text: "Buy now", categories, fallback: "other" })).category, "other");
  assert.match(wrong.asked[1].at(-1).content, /spam isn't one of the categories/);
  await assert.rejects(classify(one.chat, { text: "x", categories: "only one" }), /at least two categories/);
});

test("Sentiment: its categories, and how strongly and how sure when asked", async () => {
  const plain = standIn('{"sentiment": "negative"}');
  assert.deepEqual(await sentiment(plain.chat, { text: "This is broken again." }), { sentiment: "Negative", model: "stand-in" });
  const detailed = standIn('{"sentiment": "Happy", "strength": 2}', '{"sentiment": "Happy", "strength": 0.8, "confidence": 0.9}');
  assert.deepEqual(await sentiment(detailed.chat, { text: "Love it", categories: "Happy\nSad", detailed: true }), { sentiment: "Happy", strength: 0.8, confidence: 0.9, model: "stand-in" });
  assert.match(detailed.asked[1].at(-1).content, /strength should be a number from 0 to 1/);
});

test("Summarize: short text at once, long text in parts and then together", async () => {
  const short = standIn("It shipped.");
  assert.deepEqual(await summarize(short.chat, { text: "We shipped v2 today.", length: "short" }), { summary: "It shipped.", parts: 1, model: "stand-in" });
  assert.match(short.asked[0][0].content, /in one or two sentences/);
  const long = `${"First part. ".repeat(1200)}\n\n${"Second part. ".repeat(1200)}`;
  const parts = chunksOf(long);
  assert.ok(parts.length >= 2 && parts.every((part) => part.length <= 12_000));
  const many = standIn(...parts.map((_, at) => `part ${at + 1}`), "all of it");
  const done = await summarize(many.chat, { text: long });
  assert.equal(done.summary, "all of it");
  assert.equal(done.parts, parts.length);
  assert.match(many.asked.at(-1)[1].content, /Part 1:\npart 1/);
});
