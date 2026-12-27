import { createFile, setFileText } from "@codechatter/workspace-model";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";

import { findBreak, fingerprint, LONGEST_MS, momentsOf, PAUSE_MS, Versions, type Outcome, type SavedEdit } from "./when-broke.js";

const edit = (at: number, userId: string | null): SavedEdit => ({ seq: at, at, userId, update: new Uint8Array() });

describe("momentsOf", () => {
  it("keeps one person's edits together until a pause or someone else", () => {
    const moments = momentsOf([edit(0, "a"), edit(500, "a"), edit(900, "b"), edit(1000, "a"), edit(1001 + PAUSE_MS, "a")]);
    expect(moments.map((m) => [m.userId, m.last])).toEqual([["a", 1], ["b", 2], ["a", 3], ["a", 4]]);
  });

  it("puts a save without a name with whoever was editing", () => {
    expect(momentsOf([edit(0, "a"), edit(10, null), edit(20, "a")])).toHaveLength(1);
  });

  it("cuts typing that never pauses", () => {
    const step = PAUSE_MS / 2;
    const edits = Array.from({ length: 30 }, (_, i) => edit(i * step, "a"));
    const moments = momentsOf(edits);
    expect(moments.length).toBeGreaterThan(1);
    for (const m of moments) expect(m.to - m.from).toBeLessThanOrEqual(LONGEST_MS);
  });
});

describe("Versions", () => {
  it("rebuilds the files after each moment, and before the first", () => {
    const doc = new Y.Doc();
    const id = createFile(doc, { name: "main.py", content: "one" });
    const base = Y.encodeStateAsUpdate(doc);
    const edits: SavedEdit[] = [];
    doc.on("update", (update: Uint8Array) => edits.push({ seq: edits.length, at: edits.length * PAUSE_MS * 2, userId: "a", update }));
    setFileText(doc, id, "two");
    createFile(doc, { name: "b.txt", content: "new" });
    const versions = new Versions(base, edits, momentsOf(edits));
    expect(versions.files(-1)).toEqual([{ path: "main.py", text: "one" }]);
    expect(versions.files(0)).toEqual([{ path: "main.py", text: "two" }]);
    expect(versions.files(versions.moments.length - 1)).toEqual([{ path: "b.txt", text: "new" }, { path: "main.py", text: "two" }]);
    expect(fingerprint(versions.files(0))).toBe(fingerprint(versions.files(0)));
    expect(fingerprint(versions.files(0))).not.toBe(fingerprint(versions.files(-1)));
  });
});

describe("findBreak", () => {
  const history = (text: string) => {
    const runs: number[] = [];
    const names: Record<string, Outcome> = { p: "pass", f: "fail", s: "skip" };
    return { runs, last: text.length - 1, run: async (v: number) => (runs.push(v), names[text[v]!]!) };
  };

  it("finds the break wherever it is", async () => {
    for (let bad = 1; bad < 40; bad++) {
      const h = history("p".repeat(bad) + "f".repeat(40 - bad));
      expect(await findBreak(0, h.last, h.run)).toEqual({ kind: "found", good: bad - 1, bad });
    }
  });

  it("finds it though the oldest versions fail too, from before there was a project", async () => {
    const h = history("fffff" + "p".repeat(20) + "ffff");
    expect(await findBreak(0, h.last, h.run)).toEqual({ kind: "found", good: 24, bad: 25 });
  });

  it("needs few runs for a long history", async () => {
    const h = history("p".repeat(700) + "f".repeat(324));
    await findBreak(0, h.last, h.run);
    expect(h.runs.length).toBeLessThanOrEqual(22);
  });

  it("goes round versions that can't be tried, and says which are left", async () => {
    const h = history("ppssssff");
    expect(await findBreak(0, h.last, h.run)).toEqual({ kind: "found", good: 1, bad: 6 });
  });

  it("says when there's no break to find", async () => {
    for (const [text, kind] of [["ppp", "works-now"], ["fff", "always-failed"], ["f", "always-failed"], ["pps", "cannot-run"], ["sff", "always-failed"], ["ssf", "always-failed"]] as const) {
      const h = history(text);
      expect((await findBreak(0, h.last, h.run)).kind).toBe(kind);
    }
  });

  it("doesn't blame an edit for a test that passes only sometimes", async () => {
    let tries = 0;
    const run = async (v: number): Promise<Outcome> => (v === 0 ? "pass" : v === 2 ? "fail" : ++tries === 1 ? "fail" : "pass");
    expect(await findBreak(0, 2, run)).toEqual({ kind: "flaky", at: 1 });
  });

  it("stops when asked", async () => {
    const h = history("pppfff");
    expect(await findBreak(0, h.last, h.run, () => h.runs.length >= 3)).toEqual({ kind: "stopped" });
    expect(h.runs).toHaveLength(3);
  });
});
