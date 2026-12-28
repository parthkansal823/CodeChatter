// Made-up inputs (fast-check) for the room's shared files: whatever people do at once, and whatever a client that isn't ours writes in the document.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";

import { imageFromHtml, imageMarkdown, linkPath } from "./docs/images.js";
import { allNodes, createFile, createFolder, flatten, listTree, maps, move, rename, restore, setFileText, trash } from "./model.js";

type Act = { who: number; what: "file" | "folder" | "move" | "rename" | "trash" | "restore" | "write" | "meet"; at: number; to: number; name: string };
const act: fc.Arbitrary<Act> = fc.record({
  who: fc.nat(2),
  what: fc.constantFrom("file", "folder", "move", "rename", "trash", "restore", "write", "meet"),
  at: fc.nat(50),
  to: fc.nat(50),
  name: fc.constantFrom("a", "b", "a.txt", "A", "src"),
});

const meet = (docs: Y.Doc[]) => {
  for (const from of docs) for (const to of docs) if (from !== to) Y.applyUpdate(to, Y.encodeStateAsUpdate(from, Y.encodeStateVector(to)));
};

describe("the room's files, with three people at once", () => {
  it("end up the same for everyone, each at a path of its own", async () => {
    await fc.assert(
      fc.property(fc.array(act, { maxLength: 40 }), (acts) => {
        const docs = [new Y.Doc(), new Y.Doc(), new Y.Doc()];
        for (const { who, what, at, to, name } of acts) {
          const doc = docs[who]!;
          const nodes = allNodes(doc);
          const node = nodes[at % (nodes.length || 1)];
          const folders = nodes.filter((each) => each.kind === "folder");
          const parentId = folders[to % (folders.length + 1)]?.id ?? null;
          if (what === "meet") meet(docs);
          else if (what === "file") createFile(doc, { name, parentId, content: name });
          else if (what === "folder") createFolder(doc, { name, parentId });
          else if (!node) continue;
          else if (what === "move") move(doc, node.id, parentId);
          else if (what === "rename") rename(doc, node.id, name);
          else if (what === "trash") trash(doc, node.id);
          else if (what === "restore") restore(doc, node.id);
          else if (node.kind === "file") setFileText(doc, node.id, `${name}${at}`);
        }
        meet(docs);
        const [one, two, three] = docs.map((doc) => flatten(listTree(doc)).map(({ id, path }) => `${path} ${id}`));
        expect(two).toEqual(one);
        expect(three).toEqual(one);
        const paths = flatten(listTree(docs[0]!)).map(({ path }) => path);
        expect(new Set(paths).size).toBe(paths.length);
        // Two folders each moved into the other at the same moment would be a circle: neither may be lost.
        const live = allNodes(docs[0]!).filter((each) => !each.trashedAt);
        if (live.length === allNodes(docs[0]!).length) expect(paths.length).toBe(live.length);
      }),
      { numRuns: 300 },
    );
  });
});

it("two folders moved into each other at the same moment keep what's in them", async () => {
  const [one, two] = [new Y.Doc(), new Y.Doc()];
  const a = createFolder(one, { name: "a" });
  const b = createFolder(one, { name: "b" });
  createFile(one, { name: "work.py", parentId: a, content: "hours of work" });
  meet([one, two]);
  move(one, a, b);
  move(two, b, a);
  meet([one, two]);
  const paths = flatten(listTree(one)).map(({ path }) => path);
  expect(paths).toHaveLength(3);
  expect(paths.filter((path) => path.endsWith("work.py"))).toHaveLength(1);
  expect(flatten(listTree(two)).map(({ path }) => path)).toEqual(paths);
  // And the tree still works: another folder goes in and out of them.
  const c = createFolder(one, { name: "c" });
  expect(move(one, c, a)).toBe(true);
  expect(move(one, a, c)).toBe(false);
});

describe("a document a client of somebody's own wrote", () => {
  const name = fc.oneof(fc.constantFrom("..", ".", "", "/etc/passwd", "../../x", "a/b", "a\\b", "\u0000", "a\nb", "\uD800"), fc.string({ unit: "binary", maxLength: 12 }));

  it("never has a path that leads out of the room", async () => {
    await fc.assert(
      fc.property(fc.array(fc.tuple(name, fc.nat(6), fc.boolean()), { minLength: 1, maxLength: 7 }), (entries) => {
        const doc = new Y.Doc();
        const { nodes } = maps(doc);
        entries.forEach(([each, parent, folder], index) => {
          const entry = new Y.Map<unknown>();
          entry.set("kind", folder ? "folder" : "file");
          entry.set("name", each);
          entry.set("parentId", parent === 0 ? null : `n${parent}`);
          nodes.set(`n${index}`, entry);
        });
        nodes.set("odd", 5 as never);
        nodes.set("empty", new Y.Map());
        for (const { path } of flatten(listTree(doc))) {
          expect(path.startsWith("/")).toBe(false);
          for (const part of path.split("/")) expect([".", "..", ""]).not.toContain(part);
          expect(path).not.toContain("\u0000");
        }
      }),
      { numRuns: 1000 },
    );
  });
});

describe("pictures in Markdown", () => {
  it("a file of any name has a link, which stays one", async () => {
    await fc.assert(fc.property(fc.string({ unit: "binary", minLength: 1 }), (path) => /^[A-Za-z0-9%._~/-]*$/.test(linkPath(path))), { numRuns: 2000 });
  });

  it("any words come back from an <img>, and can't add to the tag", async () => {
    await fc.assert(
      fc.property(fc.string(), fc.integer({ min: 1, max: 99 }), (alt, width) => {
        expect(imageFromHtml(imageMarkdown("files/a.png", alt, width))).toEqual({ src: "files/a.png", alt: alt.replace(/\s+/g, " ").trim(), width });
      }),
    );
  });
});
