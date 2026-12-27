import { describe, expect, it } from "vitest";
import * as Y from "yjs";

import { writtenRanges } from "./authorship.js";

/** Two people's copies of one file, kept the same. */
function pair() {
  const [a, b] = [new Y.Doc(), new Y.Doc()];
  a.clientID = 1;
  b.clientID = 2;
  a.on("update", (update: Uint8Array, origin: unknown) => origin !== "sync" && Y.applyUpdate(b, update, "sync"));
  b.on("update", (update: Uint8Array, origin: unknown) => origin !== "sync" && Y.applyUpdate(a, update, "sync"));
  return { a: a.getText("t"), b: b.getText("t") };
}

describe("writtenRanges", () => {
  it("names the characters by who made them, in the text's order", () => {
    const { a, b } = pair();
    a.insert(0, "return a + b");
    b.insert(9, "-");
    expect(a.toString()).toBe("return a -+ b");
    expect(writtenRanges(a, 0, 13)).toEqual([[1, 0, 9], [2, 0, 1], [1, 9, 3]]);
    expect(writtenRanges(b, 0, 13)).toEqual(writtenRanges(a, 0, 13));
  });

  it("covers just the part asked for, from the middle of what someone typed", () => {
    const { a, b } = pair();
    a.insert(0, "abcdef");
    b.insert(3, "XY");
    expect(writtenRanges(a, 2, 6)).toEqual([[1, 2, 1], [2, 0, 2], [1, 3, 1]]);
    expect(writtenRanges(a, 4, 5)).toEqual([[2, 1, 1]]);
  });

  it("leaves out what was deleted, and joins what was typed one after another", () => {
    const { a } = pair();
    for (const [i, letter] of [..."hello world"].entries()) a.insert(i, letter);
    a.delete(5, 1);
    expect(a.toString()).toBe("helloworld");
    expect(writtenRanges(a, 0, 10)).toEqual([[1, 0, 5], [1, 6, 5]]);
  });

  it("counts characters as the editor does, two for an emoji, and gives nothing for nothing", () => {
    const { a } = pair();
    a.insert(0, "a👍b");
    expect(writtenRanges(a, 1, 3)).toEqual([[1, 1, 2]]);
    expect(writtenRanges(a, 2, 2)).toEqual([]);
    expect(writtenRanges(a, 4, 90)).toEqual([]);
  });
});
