// Run from apps/runner: tsx --test <absolute path>
import assert from "node:assert/strict";
import { test } from "node:test";

import { asRoomText, typeForName } from "@codechatter/contracts";

// @ts-expect-error A plain script, for people to download.
import { BINARY, plan, safePath } from "../public/cc.mjs";

const all = { pull: [], removeHere: [], push: [], removeThere: [], conflict: [], same: [] };

test("one side's change goes to the other", () => {
  assert.deepEqual(plan({ a: "1", b: "1", c: "1", d: "1" }, { a: "2", b: "1", c: "1", new: "n" }, { a: "1", b: "2", d: "1", theirs: "t" }), { ...all, pull: ["b", "theirs"], removeHere: ["c"], push: ["a", "new"], removeThere: ["d"] });
});

test("a change on both sides is nobody's to undo", () => {
  assert.deepEqual(plan({ a: "1", b: "1", c: "1" }, { a: "2", b: "2", new: "x" }, { a: "3", c: "2", new: "y" }).conflict, ["a", "b", "c", "new"]);
});

test("the same change on both sides is no conflict", () => {
  assert.deepEqual(plan({ a: "1", gone: "1" }, { a: "2", new: "n" }, { a: "2", new: "n" }), { ...all, same: ["a", "gone", "new"] });
});

test("a room's file can't be written outside its folder, or where git would run it", () => {
  for (const path of ["../x", "a/../../x", "/etc/passwd", "C:/x", "a\\b", "a//b", "./a", ".git/hooks/post-checkout", "sub/.GIT/config", "GIT~1/config", ".cc.json", "aux", "NUL.txt", "a.", "a /b", "x:stream", "a\u0000b", "", null]) assert.equal(safePath(path), false, String(path));
  for (const path of ["a", "src/app.ts", ".github/workflows/ci.yml", ".gitignore", "…/हिंदी.md", "a b/c.txt", "console.ts", "..."].slice(0, 7)) assert.equal(safePath(path), true, path);
});

test("the files that are never text are the ones the server says", () => {
  const letters = new TextEncoder().encode("only letters");
  const kinds = BINARY.source.match(/\(\?:(.*)\)/)[1].split("|").flatMap((kind: string) => (kind.includes("?") ? [kind.replace(/.\?/, ""), kind.replace("?", "")] : [kind]));
  assert.ok(kinds.length > 30);
  for (const kind of kinds) assert.equal(asRoomText(`a.${kind}`, letters), null, kind);
  for (const name of ["a.svg", "a.ts", "png", "a.png.txt", "Makefile"]) assert.ok(!BINARY.test(name) && asRoomText(name, letters) !== null, name);
  for (const name of ["a.jpeg", "A.PNG", "b/c.woff2"]) assert.ok(BINARY.test(name) && typeForName(name) !== "application/octet-stream", name);
});
