import assert from "node:assert/strict";
import { test } from "node:test";

import type { MeaningProgress } from "@codechatter/contracts";

import { isVector, likelyText, readAll, shortVector, textBehind, unreadColumns, vectorColumns, type Reading } from "./meaning";

const column = (name: string, type: string) => ({ name, type });
const table = [column("id", "integer"), column("title", "character varying(200)"), column("body", "text"), column("tags", "text[]"), column("body_embedding", "vector(768)"), column("photo", "halfvec(512)")];
const names = (columns: { name: string }[]) => columns.map(({ name }) => name);

test("tells the columns that can be searched from the text that can be read", () => {
  assert.deepEqual(names(vectorColumns(table)), ["body_embedding", "photo"]);
  assert.deepEqual(names(unreadColumns(table)), ["title"]);
  assert.equal(textBehind(table, "body_embedding")?.name, "body");
  assert.equal(textBehind(table, "photo"), undefined);
  assert.equal(isVector(column("v", "tsvector")), false);
  assert.equal(isVector(undefined), false);
});

test("offers the text that's most likely to say something", () => {
  assert.equal(likelyText([column("email", "text"), column("review_text", "text"), column("city", "text")]), "review_text");
  assert.equal(likelyText([column("email", "text"), column("city", "text")]), "city");
  assert.equal(likelyText([]), "");
});

test("shows how a vector starts and how long it is", () => {
  assert.deepEqual(shortVector("[0.12345,-0.5,3]"), { start: "[0.12, -0.50, …]", size: 3 });
  assert.deepEqual(shortVector("[1]"), { start: "[1.00]", size: 1 });
});

/** Answers each round with the next of these, and keeps what was asked. */
function rounds(...answers: MeaningProgress[]) {
  const asked: object[] = [];
  return { asked, round: async (input: object) => (asked.push(input), answers.shift()!) };
}
const made = (done: number, left: number | null, wait?: number): MeaningProgress => ({ column: "body_embedding", done, left, ...(wait && { wait }) });
const never = new AbortController().signal;

test("asks until none are left, and tells how far it is", async () => {
  const { asked, round } = rounds(made(200, 50), made(50, 0));
  const heard: Reading[] = [];
  assert.equal(await readAll(round, "body", false, never, (now) => heard.push(now), async () => {}), 250);
  assert.deepEqual(asked, [{ column: "body" }, { column: "body" }]);
  assert.deepEqual(heard.map(({ done, total }) => [done, total]), [[0, null], [200, 250], [250, 250]]);
});

test("starts over once, however long the room's limit makes it wait first", async () => {
  const { asked, round } = rounds(made(0, null, 30), made(200, 10), made(0, null, 5), made(10, 0));
  const waits: number[] = [];
  const heard: Reading[] = [];
  assert.equal(await readAll(round, "body", true, never, (now) => heard.push(now), async (ms) => void waits.push(ms)), 210);
  assert.deepEqual(asked, [{ column: "body", again: true }, { column: "body", again: true }, { column: "body" }, { column: "body" }]);
  assert.deepEqual(waits, [30_000, 5_000]);
  assert.equal(heard.filter(({ until }) => until !== null).length, 2);
  assert.equal(heard.at(-1)!.until, null);
});

test("stops when it's told to, and when rows change faster than they're read", async () => {
  const stop = new AbortController();
  const { asked, round } = rounds(made(200, 50), made(50, 0));
  assert.equal(await readAll(async (input) => { const answer = await round(input); stop.abort(); return answer; }, "body", false, stop.signal, () => {}, async () => {}), 0);
  assert.equal(asked.length, 1);
  await assert.rejects(readAll(rounds(made(3, 2), made(0, 2)).round, "body", false, never, () => {}, async () => {}), /keep changing/);
});
