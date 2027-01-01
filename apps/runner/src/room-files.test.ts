import { createBinaryFileAtPath, createFileAtPath, findByPath, textOf } from "@codechatter/workspace-model";
import { beforeEach, describe, expect, it } from "vitest";
import * as Y from "yjs";

import { changeRoomFiles, deleteRoomFile, editRoomFile, exportRoomFiles, listDetails, listRoomFiles, middleCut, readRoomFile, readRoomFiles, searchRoomFiles, versionOf, writeRoomFile } from "./room-files.js";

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

describe("the mark at a file's start", () => {
  it("doesn't count: the sandbox drops it, and a file would seem changed", () => {
    const write = [{ path: "a.cs", content: "\ufeffclass A;\n" }];
    expect(changeRoomFiles(doc, { op: "change", write, remove: [], stored: [] }).data?.change?.versions).toEqual({ "a.cs": versionOf("class A;\n") });
    expect(text("a.cs")).toBe("class A;\n");
    createFileAtPath(doc, "old.cs", "\ufeffclass B;\n");
    expect(readRoomFiles(doc, ["old.cs"]).data?.read?.files).toEqual([{ path: "old.cs", content: "class B;\n", version: versionOf("class B;\n") }]);
    expect(listDetails(doc).data?.list?.files.find((file) => file.path === "old.cs")?.version).toBe(versionOf("class B;\n"));
  });
});

describe("files that aren't text, for a program", () => {
  const blob = (letter: string) => ({ sha256: letter.repeat(64), size: 3, type: "image/png" });
  const change = (stored: { path: string; blob: ReturnType<typeof blob>; was?: string | null }[], more = {}) => changeRoomFiles(doc, { op: "change", write: [], remove: [], stored, ...more });

  it("come and go by where their bytes are", () => {
    expect(change([{ path: "img/logo.png", blob: blob("a"), was: null }]).data?.change?.versions).toEqual({ "img/logo.png": "a".repeat(64) });
    expect(listDetails(doc).data?.list?.files.find((file) => file.path === "img/logo.png")).toEqual({ path: "img/logo.png", size: 3, version: "a".repeat(64), binary: true });
    expect(readRoomFiles(doc, ["img/logo.png"]).data?.read?.left).toEqual([{ path: "img/logo.png", why: "binary", version: "a".repeat(64) }]);
  });

  it("are replaced as the same file, if nobody has since", () => {
    change([{ path: "logo.png", blob: blob("a") }]);
    const { id } = findByPath(doc, "logo.png")!;
    expect(change([{ path: "logo.png", blob: blob("c"), was: "b".repeat(64) }])).toMatchObject({ ok: false, reason: "conflict", data: { conflicts: ["logo.png"] } });
    expect(change([{ path: "logo.png", blob: blob("c"), was: "a".repeat(64) }]).ok).toBe(true);
    expect(findByPath(doc, "logo.png")).toMatchObject({ id, blob: blob("c") });
  });

  it("take a text file's place, which goes to the bin, and give it back", () => {
    const { id } = findByPath(doc, "README.md")!;
    expect(change([{ path: "README.md", blob: blob("a") }]).ok).toBe(true);
    expect(findByPath(doc, "README.md")!.id).not.toBe(id);
    expect(textOf(doc, id)!.toString()).toBe("Hello Two\n");
    expect(changeRoomFiles(doc, { op: "change", write: [{ path: "README.md", content: "Text again\n" }], remove: [], stored: [] }).ok).toBe(true);
    expect(findByPath(doc, "README.md")!.blob).toBeNull();
    expect(text("README.md")).toBe("Text again\n");
  });

  it("aren't put where a folder is, or in a file", () => {
    expect(change([{ path: "src", blob: blob("a") }]).text).toBe("src is a folder.");
    expect(change([{ path: "README.md/logo.png", blob: blob("a") }]).text).toMatch(/README\.md is a file/);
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

describe("several files at once, for a program", () => {
  const change = (write: { path: string; content: string; was?: string | null }[], remove: { path: string; was?: string | null }[] = []) => changeRoomFiles(doc, { op: "change", stored: [], write, remove });
  const paths = () => listDetails(doc).data!.list!.files.map((file) => file.path);

  it("lists them with the version a program works out from the text", () => {
    expect(listDetails(doc).data!.list).toEqual({ files: [{ path: "README.md", size: 10, version: versionOf("Hello Two\n") }, { path: "src/a.ts", size: 18, version: versionOf("one\ntwo\nthree\ntwo\n") }], more: 0 });
    // As sha256sum has it.
    expect(versionOf("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  it("reads them, and says which aren't there", () => {
    const { read } = readRoomFiles(doc, ["README.md", "gone.ts", "src"]).data!;
    expect(read!.files).toEqual([{ path: "README.md", content: "Hello Two\n", version: versionOf("Hello Two\n") }]);
    expect(read!.left).toEqual([{ path: "gone.ts", why: "missing" }, { path: "src", why: "missing" }]);
  });

  it("leaves for the next request what doesn't fit in one answer", () => {
    for (const name of ["x", "y", "z"]) createFileAtPath(doc, name, name.repeat(600_000));
    const { read } = readRoomFiles(doc, ["x", "y", "README.md"]).data!;
    expect(read!.files.map((file) => file.path)).toEqual(["x", "README.md"]);
    expect(read!.left).toEqual([{ path: "y", why: "next" }]);
  });

  it("changes them together", () => {
    const answer = change([{ path: "README.md", content: "New\n", was: versionOf("Hello Two\n") }, { path: "lib/deep/b.ts", content: "b", was: null }], [{ path: "src/a.ts", was: versionOf("one\ntwo\nthree\ntwo\n") }]);
    expect(answer).toMatchObject({ ok: true, data: { change: { versions: { "README.md": versionOf("New\n"), "lib/deep/b.ts": versionOf("b") } } } });
    expect(paths()).toEqual(["README.md", "lib/deep/b.ts"]);
    expect(text("README.md")).toBe("New\n");
  });

  it("changes nothing if one of them isn't as it was", () => {
    const answer = change([{ path: "new.ts", content: "x", was: null }, { path: "README.md", content: "Mine", was: versionOf("older") }, { path: "src/a.ts", content: "Mine", was: null }]);
    expect(answer).toMatchObject({ ok: false, reason: "conflict", data: { conflicts: ["README.md", "src/a.ts"] } });
    expect(paths()).toEqual(["README.md", "src/a.ts"]);
    expect(text("README.md")).toBe("Hello Two\n");
  });

  it("isn't put off by removing what's gone, nor by a file that becomes a folder", () => {
    expect(change([], [{ path: "gone.ts", was: versionOf("x") }]).ok).toBe(true);
    expect(change([{ path: "README.md/part.md", content: "x" }]).text).toMatch(/README\.md is a file/);
    expect(change([{ path: "README.md/part.md", content: "x" }], [{ path: "README.md" }]).ok).toBe(true);
    expect(change([{ path: "a", content: "1" }, { path: "a/b", content: "2" }]).ok).toBe(false);
    expect(change([{ path: "src", content: "x" }]).text).toMatch(/is a folder/);
  });
});

describe("every file, for an organisation's export", () => {
  const all = (doc: Y.Doc) => {
    const pages = [];
    for (let after: string | undefined; ; ) {
      const page = exportRoomFiles(doc, after).data!.export!;
      pages.push(page.files);
      if (page.next === null) return pages;
      after = page.next;
    }
  };

  it("gives them whole, with where a binary one's bytes are", () => {
    createBinaryFileAtPath(doc, "logo.png", { sha256: "a".repeat(64), size: 9, type: "image/png" });
    expect(all(doc)).toEqual([[
      { path: "README.md", size: 10, text: "Hello Two\n" },
      { path: "logo.png", size: 9, blob: "a".repeat(64) },
      { path: "src/a.ts", size: 18, text: "one\ntwo\nthree\ntwo\n" },
    ]]);
    expect(all(new Y.Doc())).toEqual([[]]);
  });

  it("misses none between pages", () => {
    const many = new Y.Doc();
    many.transact(() => {
      for (let i = 0; i < 700; i += 1) createFileAtPath(many, `${i % 40}/${i}.txt`, String(i));
    });
    const pages = all(many);
    expect(pages.map((page) => page.length)).toEqual([500, 200]);
    expect(new Set(pages.flat().map((file) => file.path)).size).toBe(700);
    // Each new file looks for its folder in the whole tree: a second here, more than five on CI's machine.
  }, 30_000);

  it("sends a page when it's full, and one long file by itself", () => {
    const big = new Y.Doc();
    for (const name of ["a", "b", "c"]) createFileAtPath(big, name, name.repeat(700_000));
    createFileAtPath(big, "d", "short");
    expect(all(big).map((page) => page.map((file) => file.path))).toEqual([["a"], ["b"], ["c", "d"]]);
  });
});
