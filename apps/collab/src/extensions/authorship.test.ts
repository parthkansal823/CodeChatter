import assert from "node:assert/strict";
import { test } from "node:test";

import { writtenRanges } from "@codechatter/workspace-model";
import * as Y from "yjs";

import { Authorship, chatAround, chatOnce, momentsOf, namesOneOf, type AiMark, type SavedUpdate } from "./authorship.js";

const MINUTE = 60_000;
const T = 1_800_000_000_000;

/** A file several people edit, and the edits as collab saves them. */
function room() {
  const saved: SavedUpdate[] = [];
  const docs = new Map<string, Y.Doc>();
  const all: Y.Doc[] = [];
  let seq = 0;
  let now = T;
  const doc = (who: string) => {
    let mine = docs.get(who);
    if (!mine) {
      mine = new Y.Doc();
      mine.clientID = docs.size + 1;
      if (all[0]) Y.applyUpdate(mine, Y.encodeStateAsUpdate(all[0]), "sync");
      mine.on("update", (update: Uint8Array, origin: unknown) => {
        if (origin === "sync") return;
        const [origins, userId] = who === "seed" ? ["collab-1:seed", null] : who === "sandbox" ? ["collab-1", null] : ["collab-1", who];
        saved.push({ seq: ++seq, at: now, userId, origin: origins!, update });
        for (const other of all) if (other !== mine) Y.applyUpdate(other, update, "sync");
      });
      docs.set(who, mine);
      all.push(mine);
    }
    return mine;
  };
  return {
    saved,
    text: (who: string) => doc(who).getText("t"),
    at: (minutes: number) => (now = T + minutes * MINUTE),
    /** Everything so far saved once more, as a replica does in case the first was lost. */
    again: () => saved.push({ seq: ++seq, at: now + 1000, userId: null, origin: "collab-1:store", update: Y.encodeStateAsUpdate(all[0]!) }),
    story(marks: AiMark[] = [], from = 0, to = Infinity, rows = saved) {
      const index = new Authorship();
      for (const row of rows) index.add(row);
      const text = all[0]!.getText("t");
      const ranges = writtenRanges(text, from, Math.min(to, text.length));
      const found = index.find(ranges);
      const whole = text.toString();
      const starts: number[] = [];
      ranges.reduce((at, [, , length], i) => ((starts[i] = at), at + length), from);
      const { moments, omitted } = momentsOf(found.pieces, marks);
      return {
        missing: found.missing,
        omitted,
        moments: moments.map((one) => ({
          who: one.userId ?? one.kind,
          minute: Math.round((one.from - T) / MINUTE),
          ai: one.withAi,
          text: one.wrote.map(([range, at, length]) => whole.slice(starts[range]! + at, starts[range]! + at + length)).join("|"),
        })),
      };
    },
  };
}

test("tells who wrote which characters, oldest first", () => {
  const r = room();
  r.text("seed").insert(0, "def add(a, b):\n");
  r.at(60);
  r.text("asha").insert(15, "    return a + b\n");
  r.at(120);
  const ben = r.text("ben");
  ben.delete(28, 1);
  ben.insert(28, "-");
  assert.equal(ben.toString(), "def add(a, b):\n    return a - b\n");
  assert.deepEqual(r.story(), {
    missing: false,
    omitted: 0,
    moments: [
      { who: "start", minute: 0, ai: false, text: "def add(a, b):\n" },
      { who: "asha", minute: 60, ai: false, text: "    return a | b\n" },
      { who: "ben", minute: 120, ai: false, text: "-" },
    ],
  });
  assert.deepEqual(r.story([], 28, 29).moments.map((one) => one.who), ["ben"], "one character has one writer");
});

test("typing is one moment until a long pause, or someone else's turn", () => {
  const r = room();
  const type = (who: string, words: string) => [...words].forEach((letter) => r.text(who).insert(r.text(who).length, letter));
  type("asha", "one ");
  r.at(5);
  type("asha", "two ");
  r.at(6);
  type("ben", "three ");
  r.at(7);
  type("asha", "four ");
  r.at(40);
  type("asha", "five");
  assert.deepEqual(r.story().moments.map((one) => [one.who, one.minute, one.text]), [
    ["asha", 0, "one two "],
    ["ben", 6, "three "],
    ["asha", 7, "four "],
    ["asha", 40, "five"],
  ]);
});

test("the copy saved in case the first was lost never takes a name away, and stands in when it was", () => {
  const r = room();
  r.text("asha").insert(0, "kept");
  r.again();
  assert.deepEqual(r.story().moments.map((one) => one.who), ["asha"]);
  const lost = r.saved.filter((row) => row.origin.endsWith(":store"));
  assert.deepEqual(r.story([], 0, Infinity, lost), { missing: false, omitted: 0, moments: [{ who: "unknown", minute: 0, ai: false, text: "kept" }] });
  assert.deepEqual(r.story([], 0, Infinity, []), { missing: true, omitted: 0, moments: [] }, "not saved yet: it says so instead of guessing");
});

test("edits read twice, or out of turn, tell the same story", () => {
  const r = room();
  r.text("asha").insert(0, "aaa");
  r.at(30);
  r.text("ben").insert(3, "bbb");
  r.at(60);
  r.text("asha").insert(6, "ccc");
  const told = r.story();
  assert.deepEqual(r.story([], 0, Infinity, [...r.saved, ...r.saved]), told);
  assert.deepEqual(r.story([], 0, Infinity, [...r.saved].reverse()), told);
});

test("what the sandbox wrote is a program's", () => {
  const r = room();
  r.text("asha").insert(0, "x=1");
  r.at(1);
  r.text("sandbox").insert(1, " ");
  assert.deepEqual(r.story().moments.map((one) => [one.who, one.text]), [["asha", "x|=1"], ["program", " "]]);
});

test("what an AI wrote is its own moment, cut out of the typing around it, and only for whoever accepted it", () => {
  const r = room();
  const asha = r.text("asha");
  asha.insert(0, "typed ");
  asha.insert(6, "from the AI ");
  asha.insert(18, "typed after");
  const mark = { userId: "asha", client: 1, clock: 6, length: 12 };
  const told = (marks: AiMark[]) => r.story(marks).moments.map((one) => [one.ai, one.text]);
  assert.deepEqual(told([mark]), [[false, "typed "], [true, "from the AI "], [false, "typed after"]]);
  assert.deepEqual(told([{ ...mark, userId: null }]).length, 3, "their account is gone, the AI's part isn't");
  assert.deepEqual(told([{ ...mark, userId: "ben" }]), [[false, "typed from the AI typed after"]], "nobody can mark someone else's writing");
  assert.deepEqual(told([{ ...mark, client: 2 }]), [[false, "typed from the AI typed after"]]);
  assert.deepEqual(r.story([mark], 8, 12).moments.map((one) => [one.ai, one.text]), [[true, "om t"]], "a part of it");
});

test("a long story keeps its first moment and the latest ones", () => {
  const r = room();
  for (let i = 0; i < 30; i++) {
    r.at(i * 60);
    r.text(i % 2 ? "ben" : "asha").insert(r.text(i % 2 ? "ben" : "asha").length, `${i},`);
  }
  const { moments, omitted } = r.story();
  assert.equal(omitted, 10);
  assert.deepEqual([moments.length, moments[0]!.text, moments[1]!.text, moments.at(-1)!.text], [20, "0,", "11,", "29,"]);
});

test("a word is named as a whole word", () => {
  assert.ok(namesOneOf("why does Calc.py fail?", ["calc.py"]));
  assert.ok(namesOneOf("`parse_date` is slow", ["parse_date"]));
  assert.ok(namesOneOf("readdress, then address", ["address"]), "a later whole one counts");
  assert.ok(!namesOneOf("the address book", ["add"]) && !namesOneOf("naïveté", ["naïve"]) && !namesOneOf("anything", []));
});

test("chat about the lines comes first, then what was said closest to them", () => {
  const moment = { from: T, to: T + 5 * MINUTE };
  const say = (id: string, minutes: number, text: string) => ({ id, by: "Ben", at: T + minutes * MINUTE, text });
  const ids = (list: Array<{ id: string }>) => list.map((one) => one.id);
  const said = [
    say("week", -3 * 24 * 60, "calc.py should subtract"),
    say("lunch", -25, "lunch?"),
    say("early", -20, "let's change calc.py"),
    say("during", 2, "ok"),
    say("after", 6, "done"),
    say("later", 14, "calc.py works now"),
    say("far", 20, "calc.py again"),
  ];
  const told = chatAround([...said, said[0]!], moment, ["calc.py"]);
  assert.deepEqual(ids(told), ["week", "early", "during", "after", "later"].filter((id) => ids(told).includes(id)), "in the order they were said");
  assert.deepEqual(told.map((one) => [one.id, one.about]), [["week", true], ["early", true], ["during", false], ["after", false], ["later", true]]);
  const busy = Array.from({ length: 9 }, (_, i) => say(`m${i}`, -i, "hm"));
  assert.deepEqual(ids(chatAround([...busy, say("named", -28, "see calc.py")], moment, ["calc.py"])), ["named", "m2", "m1", "m0"]);
});

test("each message is told once, beside the moment it's closest to", () => {
  const said = (id: string, minutes: number) => ({ id, by: "Ben", at: T + minutes * MINUTE, text: id, about: true });
  const [early, between, late] = [said("early", -5), said("between", 9), said("late", 20)];
  const story = [
    { from: T, to: T + 2 * MINUTE, chat: [early, between] },
    { from: T + 10 * MINUTE, to: T + 11 * MINUTE, chat: [early, between, late] },
    { from: T + 11 * MINUTE, to: T + 12 * MINUTE, chat: [late] },
  ];
  assert.deepEqual(chatOnce(story).map((chat) => chat.map((one) => one.id)), [["early"], ["between"], ["late"]]);
  assert.deepEqual(chatOnce([story[0]!, story[0]!]).map((chat) => chat.length), [2, 0], "as close to two: the first");
});
