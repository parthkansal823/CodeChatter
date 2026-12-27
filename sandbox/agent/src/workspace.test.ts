/** What the agent reports when a program's file changes on disk, above all when it grows past what the room can hold. */
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { BLOB_SYNC_MAX_BYTES, SYNC_MAX_BYTES } from "./rules.js";
import { Workspace } from "./workspace.js";

const binary = (size: number) => Buffer.alloc(size, 0);
const kinds = (events: Array<{ ev: string }>) => events.map((event) => event.ev);

describe("Workspace.vanished", () => {
  let root: string;
  let workspace: Workspace;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "cc-workspace-"));
    workspace = new Workspace(root);
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it("tells the room of files and folders removed before the folder was watched", async () => {
    await workspace.write("new/tree/deep/one.txt", "1");
    await workspace.write("new/tree/two.txt", "2");
    await workspace.write("new/emptied/three.txt", "3");
    await workspace.write("new/stays.txt", "4");
    await workspace.write("newer/elsewhere.txt", "5");
    rmSync(join(root, "new/tree"), { recursive: true });
    rmSync(join(root, "new/emptied/three.txt"));
    rmSync(join(root, "newer/elsewhere.txt"));
    // The files first, then their folders from the inside out. One that's only been emptied stays, and so does another folder's file.
    expect(await workspace.vanished("new")).toEqual(["new/tree/deep/one.txt", "new/tree/two.txt", "new/emptied/three.txt", "new/tree/deep", "new/tree"]);
    // Said once.
    expect(await workspace.vanished("new")).toEqual([]);
  });

  it("says nothing of what's there, or of what the room removed itself", async () => {
    await workspace.write("new/a.txt", "1");
    await workspace.write("new/gone/b.txt", "2");
    await workspace.delete("new/gone");
    expect(await workspace.vanished("new")).toEqual([]);
  });
});

describe("Workspace.inspect", () => {
  let root: string;
  let workspace: Workspace;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "cc-workspace-"));
    workspace = new Workspace(root);
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it("takes a cut-off copy back out of the room when the file passes the limit", async () => {
    // The watcher looks while a program is still writing: a piece under the limit.
    writeFileSync(join(root, "big.bin"), binary(1024));
    expect(kinds((await workspace.inspect("big.bin")).events)).toEqual(["blob"]);
    // The program finishes, over the limit: that piece must not stay in the room.
    appendFileSync(join(root, "big.bin"), binary(BLOB_SYNC_MAX_BYTES + 1));
    expect((await workspace.inspect("big.bin")).events).toEqual([
      { ev: "removed", path: "big.bin" },
      { ev: "skipped", path: "big.bin", reason: "too-large" },
    ]);
    // Said once.
    expect((await workspace.inspect("big.bin")).events).toEqual([]);
  });

  it("does the same for text", async () => {
    writeFileSync(join(root, "run.log"), "started\n");
    expect(kinds((await workspace.inspect("run.log")).events)).toEqual(["file"]);
    appendFileSync(join(root, "run.log"), "x".repeat(SYNC_MAX_BYTES + 1));
    expect(kinds((await workspace.inspect("run.log")).events)).toEqual(["removed", "skipped"]);
  });

  it("brings the file back if it shrinks under the limit", async () => {
    writeFileSync(join(root, "big.bin"), binary(1024));
    await workspace.inspect("big.bin");
    appendFileSync(join(root, "big.bin"), binary(BLOB_SYNC_MAX_BYTES + 1));
    await workspace.inspect("big.bin");
    writeFileSync(join(root, "big.bin"), binary(1024));
    expect(kinds((await workspace.inspect("big.bin")).events)).toEqual(["blob"]);
  });

  it("only skips a file that was over the limit from the start", async () => {
    writeFileSync(join(root, "big.bin"), binary(BLOB_SYNC_MAX_BYTES + 1));
    expect((await workspace.inspect("big.bin")).events).toEqual([{ ev: "skipped", path: "big.bin", reason: "too-large" }]);
  });

  it("leaves the room's own copy alone when a file the room sent passes the limit", async () => {
    await workspace.write("notes.txt", "from the room\n");
    expect((await workspace.inspect("notes.txt")).events).toEqual([]);
    appendFileSync(join(root, "notes.txt"), "x".repeat(Math.max(SYNC_MAX_BYTES, BLOB_SYNC_MAX_BYTES) + 1));
    expect(kinds((await workspace.inspect("notes.txt")).events)).toEqual(["skipped"]);
  });

  it("says when something is gone, and whether it's news to the room", async () => {
    await workspace.write("mine/a.txt", "a");
    await workspace.write("mine/deep/b.txt", "b");
    rmSync(join(root, "mine"), { recursive: true });
    expect(await workspace.inspect("mine")).toEqual({ events: [{ ev: "removed", path: "mine/a.txt" }, { ev: "removed", path: "mine/deep/b.txt" }], isDir: false, gone: true });
    expect(workspace.isNews("mine")).toBe(true);
    // The room removed it: it knows, about what was inside too, until it makes it again.
    await workspace.write("mine/deep/b.txt", "b");
    await workspace.delete("mine");
    expect([workspace.isNews("mine"), workspace.isNews("mine/deep"), workspace.isNews("mine2")]).toEqual([false, false, true]);
    await workspace.mkdir("mine");
    expect(workspace.isNews("mine")).toBe(true);
  });

  it("forgets what it knew about a deleted file", async () => {
    writeFileSync(join(root, "gone.bin"), binary(1024));
    await workspace.inspect("gone.bin");
    rmSync(join(root, "gone.bin"));
    expect((await workspace.inspect("gone.bin")).events).toEqual([{ ev: "removed", path: "gone.bin" }]);
    writeFileSync(join(root, "gone.bin"), binary(BLOB_SYNC_MAX_BYTES + 1));
    expect(kinds((await workspace.inspect("gone.bin")).events)).toEqual(["skipped"]);
  });
});
