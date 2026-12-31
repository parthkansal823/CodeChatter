import { describe, expect, it } from "vitest";
import * as Y from "yjs";

import { BIN_KEPT_MS, binEntries, emptyBin } from "./bin.js";
import { breakpointMap } from "./breakpoints.js";
import { createFile, createFolder, findByPath, flatten, listTree, maps, move, pathOf, restore, textOf, trash } from "./model.js";
import { ensureNotebook, notebooks } from "./notebook.js";

const paths = (doc: Y.Doc) => flatten(listTree(doc)).map((node) => node.path);
const deletedAt = (doc: Y.Doc, id: string, when: number) => maps(doc).nodes.get(id)!.set("trashedAt", when);

function room() {
  const doc = new Y.Doc();
  const src = createFolder(doc, { name: "src" });
  const lib = createFolder(doc, { name: "lib", parentId: src });
  const app = createFile(doc, { name: "app.ts", parentId: src, content: "app" });
  const deep = createFile(doc, { name: "deep.ts", parentId: lib, content: "deep" });
  const readme = createFile(doc, { name: "README.md", content: "read" });
  return { doc, src, lib, app, deep, readme };
}

describe("deleted files", () => {
  it("lists what was deleted, the latest first, with the folder it goes back to", () => {
    const { doc, app, readme } = room();
    expect(binEntries(doc)).toEqual([]);
    deletedAt(doc, app, 1000);
    deletedAt(doc, readme, 2000);
    expect(binEntries(doc)).toEqual([
      { id: readme, kind: "file", name: "README.md", folder: "", trashedAt: 2000, files: 0 },
      { id: app, kind: "file", name: "app.ts", folder: "src", trashedAt: 1000, files: 0 },
    ]);
  });

  it("lists a deleted folder once, with the files that come back with it", () => {
    const { doc, src, app } = room();
    trash(doc, app);
    trash(doc, src);
    expect(binEntries(doc)).toMatchObject([{ id: src, kind: "folder", files: 1 }]);
    restore(doc, src);
    expect(paths(doc)).toContain("src/lib/deep.ts");
    // It was deleted by itself before its folder was, so it's still deleted, and can be put back now.
    expect(binEntries(doc)).toMatchObject([{ id: app, folder: "src" }]);
  });

  it("keeps what's typed in a file while it's deleted", () => {
    const { doc, app } = room();
    const text = textOf(doc, app)!;
    trash(doc, app);
    text.insert(3, " and more");
    restore(doc, app);
    expect(findByPath(doc, "src/app.ts")?.id).toBe(app);
    expect(textOf(doc, app)!.toString()).toBe("app and more");
  });

  it("takes away what was deleted long enough ago, with everything in it, and nothing else", () => {
    const { doc, src, lib, app, deep, readme } = room();
    const now = Date.now();
    deletedAt(doc, lib, now - BIN_KEPT_MS - 1000);
    deletedAt(doc, readme, now - BIN_KEPT_MS + 60_000);
    expect(emptyBin(doc, { before: now - BIN_KEPT_MS })).toBe(2);
    expect([lib, deep].some((id) => maps(doc).nodes.has(id) || maps(doc).contents.has(id))).toBe(false);
    expect(binEntries(doc).map((entry) => entry.id)).toEqual([readme]);
    expect(paths(doc)).toEqual(["src", "src/app.ts"]);
    expect(textOf(doc, app)!.toString()).toBe("app");
    expect(pathOf(doc, src)).toBe("src");
  });

  it("takes away only what's deleted, whatever it's asked for", () => {
    const { doc, app, readme } = room();
    trash(doc, readme);
    expect(emptyBin(doc, { ids: [app, readme, "no-such-file"] })).toBe(1);
    expect(paths(doc)).toContain("src/app.ts");
    expect(binEntries(doc)).toEqual([]);
    expect(emptyBin(doc, { ids: [app] })).toBe(0);
  });

  it("leaves a file alone that was moved out of a deleted folder", () => {
    const { doc, src, lib, deep } = room();
    move(doc, deep, src);
    trash(doc, lib);
    emptyBin(doc, { ids: [lib] });
    expect(paths(doc)).toContain("src/deep.ts");
  });

  it("takes a notebook's cells and a file's breakpoints along", () => {
    const { doc, app } = room();
    const book = createFile(doc, { name: "a.ipynb", content: "" });
    ensureNotebook(doc, book);
    breakpointMap(doc).set(app, new Y.Array());
    trash(doc, book);
    trash(doc, app);
    emptyBin(doc, { ids: [book, app] });
    expect(notebooks(doc).has(book)).toBe(false);
    expect(breakpointMap(doc).has(app)).toBe(false);
  });

  it("makes the document smaller", () => {
    const { doc } = room();
    for (let n = 0; n < 200; n++) trash(doc, createFile(doc, { name: `out-${n}.txt`, content: "x".repeat(2000) }));
    const before = Y.encodeStateAsUpdate(doc).length;
    emptyBin(doc, { before: Date.now() + 1000 });
    expect(Y.encodeStateAsUpdate(doc).length).toBeLessThan(before / 10);
  });

  it("ends when two deleted folders are inside each other", () => {
    const { doc, src, lib } = room();
    maps(doc).nodes.get(src)!.set("parentId", lib);
    trash(doc, src);
    expect(() => binEntries(doc)).not.toThrow();
    emptyBin(doc, { ids: [src] });
    expect(paths(doc)).toEqual(["README.md"]);
  });
});
