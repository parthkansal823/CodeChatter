// Made-up inputs (fast-check) for what the runner reads from a sandbox, where a file can have any name: git's status and history.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import { parseLog, parseStatus } from "./git.js";
import { parseRepositories } from "./git-repositories.js";

// Anything a name can have on Linux: all but a slash (which makes a folder) and NUL.
const name = fc.string({ unit: "grapheme", minLength: 1, maxLength: 20 }).map((each) => each.replace(/[\0/]/g, "x")).filter((each) => ![".", ".."].includes(each));
const path = fc.array(name, { minLength: 1, maxLength: 3 }).map((parts) => parts.join("/"));
const ID = "a".repeat(40);

describe("git's status", () => {
  const change = fc.oneof(
    fc.record({ kind: fc.constant("new" as const), path }),
    fc.record({ kind: fc.constant("changed" as const), path }),
    fc.record({ kind: fc.constant("renamed" as const), path, from: path }),
    fc.record({ kind: fc.constant("conflict" as const), path }),
  );

  it("gives each file by its own name, whatever is in it", async () => {
    await fc.assert(
      fc.property(fc.array(change, { maxLength: 8 }), (changes) => {
        const raw = changes.map((each) => {
          if (each.kind === "new") return `? ${each.path}\0`;
          if (each.kind === "changed") return `1 .M N... 100644 100644 100644 ${ID} ${ID} ${each.path}\0`;
          if (each.kind === "renamed") return `2 R. N... 100644 100644 100644 ${ID} ${ID} R100 ${each.path}\0${each.from}\0`;
          return `u UU N... 100644 100644 100644 100644 ${ID} ${ID} ${ID} ${each.path}\0`;
        });
        const status = parseStatus(`# branch.oid ${ID}\0# branch.head main\0${raw.join("")}`);
        expect(status).toMatchObject({ branch: "main", head: "aaaaaaa", inside: [] });
        expect(status.changes.map(({ path: where, from }) => ({ where, from }))).toEqual(changes.map((each) => ({ where: each.path, from: each.kind === "renamed" ? each.from : null })));
        expect(status.changes.map(({ conflict }) => conflict)).toEqual(changes.map(({ kind }) => kind === "conflict"));
      }),
      { numRuns: 1000 },
    );
  });
});

describe("what a sandbox answers", () => {
  it("can be anything without stopping the runner", async () => {
    const anything = fc.array(fc.constantFrom("\0", "\n", "\x1f", "\x1e", "1 ", "2 ", "u ", "? ", "# branch.head ", ".git", "/", "a", " ", "é"), { maxLength: 30 }).map((parts) => parts.join(""));
    await fc.assert(
      fc.property(anything, (raw) => {
        parseStatus(raw);
        parseLog(raw);
        for (const { folder } of parseRepositories(raw)) expect(folder.startsWith("/") || folder.split("/").includes("..")).toBe(false);
      }),
      { numRuns: 3000 },
    );
  });
});
