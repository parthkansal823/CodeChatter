import assert from "node:assert/strict";
import { test } from "node:test";

import { ignoredBy, leaveOut, leftOutNote } from "./left-out";
import { changesOf } from "./merge";

const map = (files: Record<string, string>) => new Map(Object.entries(files));

test("a .gitignore is read as git reads it", () => {
  const ignored = ignoredBy(
    map({
      ".gitignore": "# built\nnode_modules/\n/dist\n*.log\n!keep.log\ndocs/**/draft.md\nsecret?.txt\nfile[0-9].js\n[!a]bc\nout/**\n\\#odd\ntrailing   \nbuild/",
      "web/.gitignore": "local\n!*.log\n",
    }),
  );
  const names = (paths: string[]) => paths.filter(ignored);
  assert.deepEqual(names(["node_modules/a/index.js", "web/node_modules/b.js", "node_modules"]), ["node_modules/a/index.js", "web/node_modules/b.js"]);
  assert.deepEqual(names(["dist/a.js", "web/dist/a.js", "distance.js"]), ["dist/a.js"]);
  assert.deepEqual(names(["a.log", "x/b.log", "keep.log", "x/keep.log", "web/c.log", "a.log.txt"]), ["a.log", "x/b.log"]);
  assert.deepEqual(names(["docs/draft.md", "docs/a/b/draft.md", "a/docs/draft.md"]), ["docs/draft.md", "docs/a/b/draft.md"]);
  assert.deepEqual(names(["secret1.txt", "secret12.txt", "file3.js", "filea.js", "xbc", "abc"]), ["secret1.txt", "file3.js", "xbc"]);
  assert.deepEqual(names(["out/a/b", "#odd", "trailing", "build", "web/local/x", "local"]), ["out/a/b", "#odd", "trailing", "web/local/x"]);
  // Nothing inside an ignored folder comes back.
  assert.equal(ignoredBy(map({ ".gitignore": "logs/\n!logs/keep.txt" }))("logs/keep.txt"), true);
  assert.equal(ignoredBy(map({}))("a.js"), false);
});

test("secrets and ignored files don't go to GitHub, unless they're there already", () => {
  const room = map({ ".env": "A=2", "api/.env.local": "B=1", ".env.example": "A=", "server.key": "k", "a.js": "1", "debug.log": "x", ".gitignore": "*.log" });
  const all = changesOf(map({}), room);
  const { goes, leftOut } = leaveOut(all, room);
  assert.deepEqual(goes.map((change) => change.path).sort(), [".env.example", ".gitignore", "a.js"]);
  assert.equal(leftOutNote(leftOut), ".env, api/.env.local, server.key (they hold secrets), debug.log (in .gitignore)");
  const there = leaveOut(changesOf(map({ ".env": "A=1", "debug.log": "y" }), room), room);
  assert.ok(there.goes.some((change) => change.path === ".env") && there.goes.some((change) => change.path === "debug.log"));
  assert.equal(leftOutNote([{ path: ".env", why: "secrets" }]), ".env (it holds secrets)");
});
