/** Emacs keys without an editor: key presses, the prefix, the kill ring, words and swapping. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { capitalize, emacsKey, EmacsKeys, endOf, KILL_RING_SIZE, KillRing, transpose, wordEnd, wordStart, type Lines } from "./emacs-keys";

const press = (key: string, code: string, mods: Partial<Record<"ctrlKey" | "altKey" | "metaKey" | "shiftKey", boolean>> = {}) => emacsKey({ key, code, ctrlKey: false, altKey: false, metaKey: false, shiftKey: false, ...mods });
const lines = (text: string): Lines => { const all = text.split("\n"); return { count: all.length, line: (n) => all[n - 1]! }; };
const place = (lineNumber: number, column: number) => ({ lineNumber, column });

describe("emacsKey", () => {
  it("writes keys as Emacs does", () => {
    assert.equal(press("f", "KeyF", { ctrlKey: true }), "C-f");
    assert.equal(press(" ", "Space", { ctrlKey: true }), "C-Space");
    assert.equal(press("<", "Comma", { altKey: true, shiftKey: true }), "M-<");
    assert.equal(press("_", "Minus", { ctrlKey: true, shiftKey: true }), "C-_");
    assert.equal(press("Backspace", "Backspace", { altKey: true }), "M-Backspace");
    assert.equal(press("Delete", "Delete", { shiftKey: true }), "S-Delete");
    assert.equal(press("F", "KeyF", { ctrlKey: true }), "C-f"); // Caps Lock
  });
  it("goes by the key's place when Option types another character", () => {
    assert.equal(press("ƒ", "KeyF", { altKey: true }), "M-f");
    assert.equal(press("¯", "Comma", { altKey: true, shiftKey: true }), "M-<");
  });
  it("leaves lone modifiers, AltGr and Cmd alone, and Ctrl+Shift letters to the room", () => {
    assert.equal(press("Control", "ControlLeft", { ctrlKey: true }), null);
    assert.equal(press("@", "KeyQ", { ctrlKey: true, altKey: true }), null);
    assert.equal(press("c", "KeyC", { metaKey: true }), null);
    assert.equal(new EmacsKeys().press(press("F", "KeyF", { ctrlKey: true, shiftKey: true })!).kind, "none");
  });
});

describe("the C-x prefix", () => {
  it("waits for the next key, then starts again", () => {
    const keys = new EmacsKeys();
    assert.deepEqual(keys.press("C-x"), { kind: "prefix", keys: "C-x" });
    assert.deepEqual(keys.press("C-s"), { kind: "command", command: "save" });
    assert.deepEqual(keys.press("C-s"), { kind: "command", command: "find" });
  });
  it("says when a sequence isn't a command, and C-g gives up on it", () => {
    const keys = new EmacsKeys();
    keys.press("C-x");
    assert.deepEqual(keys.press("q"), { kind: "undefined", keys: "C-x q" });
    assert.deepEqual(keys.press("q"), { kind: "none" });
    keys.press("C-x");
    assert.deepEqual(keys.press("C-g"), { kind: "command", command: "cancel" });
    keys.press("C-x");
    keys.reset();
    assert.deepEqual(keys.press("u"), { kind: "none" });
  });
});

describe("the kill ring", () => {
  it("joins kills in a row, after or before", () => {
    const ring = new KillRing();
    ring.kill("two ");
    ring.kill("three", "after");
    ring.kill("one ", "before");
    assert.equal(ring.yank(), "one two three");
    assert.equal(ring.older(), "one two three");
  });
  it("goes back through older kills and round again; a new kill starts from the top", () => {
    const ring = new KillRing();
    for (const text of ["a", "b", "c"]) ring.kill(text);
    assert.deepEqual([ring.yank(), ring.older(), ring.older(), ring.older()], ["c", "b", "a", "c"]);
    ring.older();
    ring.kill("d");
    assert.equal(ring.yank(), "d");
  });
  it("keeps ten, ignores nothing killed, and has nothing at first", () => {
    const ring = new KillRing();
    assert.equal(ring.yank(), null);
    assert.equal(ring.older(), null);
    for (let n = 0; n < KILL_RING_SIZE + 3; n++) ring.kill(String(n));
    ring.kill("");
    const seen = [ring.yank(), ...Array.from({ length: KILL_RING_SIZE - 1 }, () => ring.older())];
    assert.equal(new Set(seen).size, KILL_RING_SIZE);
    assert.equal(ring.older(), String(KILL_RING_SIZE + 2));
  });
});

describe("words and places", () => {
  it("finds word ends and starts, over lines and past emoji", () => {
    const text = lines("let a_b = 😀 café;\n\n  next");
    assert.deepEqual(wordEnd(text, place(1, 1)), place(1, 4));
    assert.deepEqual(wordEnd(text, place(1, 4)), place(1, 8));
    assert.deepEqual(wordEnd(text, place(1, 8)), place(1, 18));
    assert.deepEqual(wordEnd(text, place(1, 18)), place(3, 7));
    assert.deepEqual(wordEnd(text, place(3, 7)), place(3, 7));
    assert.deepEqual(wordStart(text, place(3, 3)), place(1, 14));
    assert.deepEqual(wordStart(text, place(1, 14)), place(1, 5));
    assert.deepEqual(wordStart(text, place(1, 1)), place(1, 1));
  });
  it("swaps characters, the last two at a line's end, and never half an emoji", () => {
    assert.deepEqual(transpose("abc", 2), { from: 1, to: 3, text: "ba" });
    assert.deepEqual(transpose("abc", 4), { from: 2, to: 4, text: "cb" });
    assert.deepEqual(transpose("a😀", 2), { from: 1, to: 4, text: "😀a" });
    assert.equal(transpose("abc", 1), null);
    assert.equal(transpose("a", 2), null);
    assert.equal(transpose("", 1), null);
  });
  it("knows where put-in text ends, and capitalises one word", () => {
    assert.deepEqual(endOf(place(2, 5), "abc"), place(2, 8));
    assert.deepEqual(endOf(place(2, 5), "a\r\nbc\n"), place(4, 1));
    assert.equal(capitalize("  hELLO"), "  Hello");
  });
});
