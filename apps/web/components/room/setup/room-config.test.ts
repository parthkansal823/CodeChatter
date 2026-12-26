/** Changing room.json from the web without losing what it holds. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createFileAtPath, findByPath, textOf } from "@codechatter/workspace-model";
import * as Y from "yjs";

import { canRunFile, readRoomConfig, toolsIn, updateRoomConfig } from "./room-config";

const PATH = ".codechatter/room.json";
const text = (doc: Y.Doc) => textOf(doc, findByPath(doc, PATH)!.id)!.toString();

describe("room.json from the web", () => {
  it("makes the file, then changes only what's asked, keeping what it doesn't know", () => {
    const doc = new Y.Doc();
    assert.equal(readRoomConfig(doc), null);
    assert.equal(updateRoomConfig(doc, { dev: "make dev", port: 80 }, "u"), null);
    assert.deepEqual(JSON.parse(text(doc)), { dev: "make dev", port: 80 });

    const other = new Y.Doc();
    createFileAtPath(other, PATH, '{ "note": "ours", "dev": "a", "tools": ["zig"] }');
    assert.equal(updateRoomConfig(other, { dev: "b", tools: [], run: { ".xyz": "xyz {file}" } }, "u"), null);
    assert.deepEqual(JSON.parse(text(other)), { note: "ours", dev: "b", run: { ".xyz": "xyz {file}" } });
  });
  it("leaves a broken file, and refuses settings the sandbox would", () => {
    const doc = new Y.Doc();
    createFileAtPath(doc, PATH, "{ oops");
    assert.match(updateRoomConfig(doc, { dev: "x" }, "u") ?? "", /isn't valid JSON/);
    assert.equal(text(doc), "{ oops");
    assert.match(updateRoomConfig(new Y.Doc(), { tools: ["--rm"] }, "u") ?? "", /package name/);
  });
  it("knows which files Run can take", () => {
    const doc = new Y.Doc();
    const file = (path: string, body = "") => ({ id: createFileAtPath(doc, path, body), path });
    const [python, script, odd] = [file("a.py"), file("deploy", "#!/usr/bin/env fish\n"), file("a.xyz", "hi")];
    assert.deepEqual([python, script, odd].map((each) => canRunFile(doc, each)), [true, true, false]);
    updateRoomConfig(doc, { run: { ".xyz": "cat {file}" } }, "u");
    assert.equal(canRunFile(doc, odd), true);
  });
  it("reads a list of tools as people type it", () => {
    assert.deepEqual(toolsIn(" julia, go=1.22  zig,julia "), ["julia", "go=1.22", "zig"]);
  });
});
