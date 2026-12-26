import { createFileAtPath, findByPath, textOf } from "@codechatter/workspace-model";
import { beforeEach, describe, expect, it } from "vitest";
import * as Y from "yjs";

import { deleteRoomFile, editRoomFile, listRoomFiles, middleCut, readRoomFile, searchRoomFiles, writeRoomFile } from "./room-files.js";

let doc: Y.Doc;
const text = (path: string) => textOf(doc, findByPath(doc, path)!.id)!.toString();
beforeEach(() => {
  doc = new Y.Doc();
  createFileAtPath(doc, "src/a.ts", "one\ntwo\nthree\ntwo\n");
  createFileAtPath(doc, "README.md", "Hello Two\n");
});

describe("reading", () => {
  it("lists files by path", () => {
    expect(listRoomFiles(doc).text).toBe("README.md\nsrc/a.ts");
    expect(listRoomFiles(new Y.Doc()).text).toMatch(/no files/);
  });

  it("gives a file whole, or the lines asked for with where they are", () => {
    expect(readRoomFile(doc, { op: "read", path: "README.md", line: 1, lines: 1000 })).toEqual({ ok: true, text: "Hello Two\n" });
    expect(readRoomFile(doc, { op: "read", path: "src/a.ts", line: 2, lines: 2 }).text).toBe("[Lines 2 to 3 of 4. Read on from line 4 if you need more.]\ntwo\nthree");
    expect(readRoomFile(doc, { op: "read", path: "src/a.ts", line: 9, lines: 1 })).toEqual({ ok: false, text: "src/a.ts has 4 lines." });
    expect(readRoomFile(doc, { op: "read", path: "src", line: 1, lines: 1 }).ok).toBe(false);
    expect(readRoomFile(doc, { op: "read", path: "gone.ts", line: 1, lines: 1 }).text).toMatch(/no gone\.ts/);
  });

  it("searches as it's told", () => {
    expect(searchRoomFiles(doc, { op: "search", query: "two", matchCase: false }).text.split("\n").sort()).toEqual(["README.md:1: Hello Two", "src/a.ts:2: two", "src/a.ts:4: two"]);
    expect(searchRoomFiles(doc, { op: "search", query: "Two", matchCase: true }).text).toBe("README.md:1: Hello Two");
    expect(searchRoomFiles(doc, { op: "search", query: "nope", matchCase: false }).text).toMatch(/^Nothing/);
  });
});

describe("changing", () => {
  it("makes a file with its folders, or replaces it as the same file", () => {
    const id = findByPath(doc, "README.md")!.id;
    expect(writeRoomFile(doc, { op: "write", path: "README.md", content: "New\n" }).text).toBe("Replaced README.md, 1 line.");
    expect([findByPath(doc, "README.md")!.id, text("README.md")]).toEqual([id, "New\n"]);
    expect(writeRoomFile(doc, { op: "write", path: "deep/er/x.txt", content: "" }).ok).toBe(true);
    expect(text("deep/er/x.txt")).toBe("");
  });

  it("won't put a file inside a file, or over a folder", () => {
    expect(writeRoomFile(doc, { op: "write", path: "README.md/x", content: "" }).ok).toBe(false);
    expect(writeRoomFile(doc, { op: "write", path: "src", content: "" }).ok).toBe(false);
  });

  it("edits the one place meant, and asks when it isn't clear which", () => {
    const edit = (oldText: string, newText: string, all = false) => editRoomFile(doc, { op: "edit", path: "src/a.ts", oldText, newText, all });
    expect(edit("three", "$& 3").ok).toBe(true);
    expect(text("src/a.ts")).toBe("one\ntwo\n$& 3\ntwo\n");
    expect(edit("two", "2").text).toMatch(/2 times/);
    expect(edit("gone", "x").text).toMatch(/read it again/);
    expect(edit("two", "2", true).text).toBe("Changed src/a.ts in 2 places.");
    expect(text("src/a.ts")).toBe("one\n2\n$& 3\n2\n");
  });

  it("deletes to the bin", () => {
    expect(deleteRoomFile(doc, "src").ok).toBe(true);
    expect(findByPath(doc, "src/a.ts")).toBeNull();
    expect(deleteRoomFile(doc, "src").ok).toBe(false);
  });
});

it("keeps both ends of long output", () => {
  const cut = middleCut(`start${"x".repeat(1000)}end`, 100);
  expect(cut.startsWith("start") && cut.endsWith("end") && cut.includes("908 characters left out")).toBe(true);
  expect(middleCut("short", 100)).toBe("short");
});
