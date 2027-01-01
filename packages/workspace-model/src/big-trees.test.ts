import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";

import { buildTree, type PageRecord } from "./docs/pages-model.js";
import { allNodes, flatten, listTree, resolveSiblingNames, type NodeRecord } from "./model.js";

/** A room's files as anyone who may edit it could write them. */
function files(nodes: Array<Partial<Omit<NodeRecord, "blob">> & { id: string }>): Y.Doc {
  const doc = new Y.Doc();
  doc.transact(() => {
    for (const { id, ...fields } of nodes) doc.getMap("nodes").set(id, new Y.Map(Object.entries({ kind: "file", name: "a", createdAt: 1, ...fields })));
  });
  return doc;
}
const took = (work: () => unknown) => {
  const from = process.threadCpuUsage().user;
  work();
  return (process.threadCpuUsage().user - from) / 1000;
};
const MANY = 10_000;

describe("a room with a great many files", () => {
  // Every service lists the files after every change, and one server does it for every room.
  it("lists them at once, however they're named and however deep they are", () => {
    const sameName = files(Array.from({ length: MANY }, (_, i) => ({ id: `n${i}` })));
    // A name in capitals and small letters is the same name.
    const sameButForCase = files(Array.from({ length: MANY }, (_, i) => ({ id: `n${i}`, name: [...i.toString(2).padStart(14, "0")].map((bit) => (bit === "1" ? "A" : "a")).join("") })));
    const nested = files(Array.from({ length: MANY }, (_, i) => ({ id: `n${i}`, kind: "folder" as const, parentId: i ? `n${i - 1}` : null })));
    const circle = files(Array.from({ length: MANY }, (_, i) => ({ id: `n${i}`, kind: "folder" as const, parentId: `n${(i + 1) % MANY}` })));
    expect(took(() => expect(new Set(listTree(sameName).map((node) => node.path)).size).toBe(MANY))).toBeLessThan(1500);
    expect(took(() => expect(new Set(listTree(sameButForCase).map((node) => node.path.toLowerCase())).size).toBe(MANY))).toBeLessThan(1500);
    expect(took(() => listTree(nested))).toBeLessThan(1500);
    expect(took(() => expect(listTree(circle).map((node) => node.id)).toEqual(["n0"]))).toBeLessThan(1500);
  }, 120_000);

  it("and its pages", () => {
    const page = (i: number): PageRecord => ({ id: `p${i}`, title: "", icon: "", parentId: i ? `p${i - 1}` : null, order: 0, kind: "page", createdBy: null, createdAt: 0, updatedAt: 0, trashedAt: null, links: [], tags: [], text: "", publishToken: null, publishedAt: null });
    expect(took(() => buildTree(Array.from({ length: MANY }, (_, i) => page(i))))).toBeLessThan(1500);
  }, 120_000);
});

describe("the same for everyone", () => {
  // The rules as they were first written, one file at a time. Browsers that were open before the change still go by them.
  function up(node: NodeRecord, byId: Map<string, NodeRecord>): NodeRecord[] {
    const way: NodeRecord[] = [];
    for (let at: NodeRecord | undefined = node; at && !way.includes(at); at = at.parentId ? byId.get(at.parentId) : undefined) way.push(at);
    return way;
  }
  function names(siblings: NodeRecord[]): Map<string, string> {
    const taken = new Set<string>();
    const shown = new Map<string, string>();
    for (const node of [...siblings].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))) {
      const dot = node.kind === "file" ? node.name.lastIndexOf(".") : -1;
      const [stem, extension] = dot > 0 ? [node.name.slice(0, dot), node.name.slice(dot)] : [node.name, ""];
      let name = node.name;
      for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${stem} (${n})${extension}`;
      taken.add(name.toLowerCase());
      shown.set(node.id, name);
    }
    return shown;
  }

  const id = fc.constantFrom("a", "b", "c", "d", "e", "f", "g");
  const node = fc.record({
    id,
    kind: fc.constantFrom("file" as const, "folder" as const),
    name: fc.constantFrom("a", "A", "a.txt", "A.TXT", "a (2)", "a (2).txt", "a (3).txt", "a (2) (2).txt", ".env", "ΑΣ.ΑΣ", "ας.ας", "b"),
    parentId: fc.option(fc.oneof(id, fc.constant("gone"))),
    createdAt: fc.integer({ min: 0, max: 3 }),
    trashedAt: fc.option(fc.constant(5), { freq: 4 }),
  });

  it("names and places them as before", async () => {
    await fc.assert(
      fc.property(fc.uniqueArray(node, { selector: (one) => one.id }), (nodes) => {
        const all = allNodes(files(nodes));
        const byId = new Map(all.map((one) => [one.id, one]));
        expect(resolveSiblingNames(all)).toEqual(names(all));
        const live = all.filter((one) => up(one, byId).every((above) => above.trashedAt === null));
        // The first one by id of folders that are in each other is at the top.
        const under = (one: NodeRecord) => {
          if (!one.parentId || !byId.has(one.parentId)) return null;
          const way = up(one, byId);
          return way.at(-1)!.parentId === one.id && way.every((other) => one.id <= other.id) ? null : one.parentId;
        };
        const expected = live.map((one) => {
          const siblings = live.filter((other) => under(other) === under(one));
          return [one.id, under(one), names(siblings).get(one.id)];
        });
        const reached = (one: unknown[]): boolean => one[1] === null || expected.some((other) => other[0] === one[1] && byId.get(other[0] as string)!.kind === "folder" && reached(other));
        const shown = flatten(listTree(files(nodes)));
        const parentOf = new Map(shown.flatMap((one) => one.children.map((child) => [child.id, one.id])));
        const sorted = (list: unknown[][]) => list.map((one) => JSON.stringify(one)).sort();
        expect(sorted(shown.map((one) => [one.id, parentOf.get(one.id) ?? null, one.name]))).toEqual(sorted(expected.filter(reached)));
      }),
      { numRuns: 2000 },
    );
  });
});
