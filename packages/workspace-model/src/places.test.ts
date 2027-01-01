import * as fc from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";

import { createFileAtPath, findByPath, flatten, initDoc, listTree, textOf, trash } from "./model.js";
import { Places } from "./places.js";

const room = () => {
  const doc = new Y.Doc();
  initDoc(doc, "blank", [{ path: "src/main.py", content: "" }]);
  return doc;
};
/** What the room shows, without ids: they're made up. */
const shown = (doc: Y.Doc) => flatten(listTree(doc)).map((node) => `${node.kind} ${node.path}${node.kind === "file" ? ` = ${textOf(doc, node.id)?.toString()}` : ""}`).sort();

describe("Places", () => {
  afterEach(() => vi.restoreAllMocks());

  it("puts files where createFileAtPath does, finds them, and bins them, whatever they're called", async () => {
    // Names that are the same in small letters, with spaces around them, already numbered, and a file where a folder is asked for.
    const name = fc.constantFrom("a", "A", "a.txt", "A.TXT", "a (2).txt", "b", " b", "src", "Src", "main.py");
    const path = fc.array(name, { minLength: 1, maxLength: 3 }).map((parts) => parts.join("/"));
    const step = fc.record({ path, bin: fc.boolean() });
    await fc.assert(
      fc.property(fc.array(step, { maxLength: 14 }), (steps) => {
        // Each made later than the last: of two with the same name, the older one keeps it.
        let now = 0;
        vi.spyOn(Date, "now").mockImplementation(() => ++now);
        const [one, other] = [room(), room()];
        const places = new Places(one);
        steps.forEach(({ path, bin }, index) => {
          const there = findByPath(other, path);
          expect(places.find(path)?.kind ?? null).toBe(there?.kind ?? null);
          if (there) expect(places.find(path)?.files).toBe(there.kind === "file" ? 1 : flatten(there.children).filter((node) => node.kind === "file").length);
          if (bin) {
            places.trash(path);
            if (there) trash(other, there.id);
          } else if (there?.kind !== "file") {
            places.create(path, String(index));
            createFileAtPath(other, path, String(index));
          }
        });
        expect(shown(one)).toEqual(shown(other));
      }),
      { numRuns: 1500 },
    );
    // 1,500 rooms take longer than a test's usual five seconds on a busy computer.
  }, 60_000);

  it("finds the one that's called this, but shown with a number", () => {
    const doc = room();
    const places = new Places(doc);
    places.create("src/log.txt", "a");
    const id = places.create("src/Log.txt", "b");
    // Made in the same moment, either can have the name.
    const [plain, other] = places.find("src/log.txt") ? ["log.txt", "Log.txt"] : ["Log.txt", "log.txt"];
    expect(places.find(`src/${other}`)).toBeNull();
    expect(places.called(`src/${other}`)?.id === id).toBe(other === "Log.txt");
    expect(places.called(`src/${plain}`)).toBeNull();
    expect(places.called("log.txt")).toBeNull();
    expect(places.called("nowhere/log.txt")).toBeNull();
  });

  it("puts thousands of files in without reading the room for each", () => {
    const doc = room();
    const places = new Places(doc);
    const from = process.threadCpuUsage().user;
    doc.transact(() => {
      for (let i = 0; i < 5000; i++) if (!places.find(`src/part${i % 40}/deep/file${i}.ts`)) places.create(`src/part${i % 40}/deep/file${i}.ts`, "x");
    });
    expect((process.threadCpuUsage().user - from) / 1000).toBeLessThan(2000);
    expect(flatten(listTree(doc)).filter((node) => node.kind === "file")).toHaveLength(5001);
  });
});
