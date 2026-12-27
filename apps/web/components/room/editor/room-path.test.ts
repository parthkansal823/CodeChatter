import assert from "node:assert/strict";
import { test } from "node:test";

import { roomPath, roomUri } from "./room-path";

/** As Monaco reads an address: its path is decoded, once. */
const parsed = (uri: string) => ({ scheme: "file", path: decodeURIComponent(uri.slice("file://".length)) });

test("a file's path survives being an address", () => {
  for (const path of ["src/app.ts", "100%.py", "%41.txt", "50%25 off/%.md", "a b/é#?.ts", "%2e%2e/x"]) assert.equal(roomPath(parsed(roomUri(path))), path);
});

test("only the room's files have one", () => {
  assert.equal(roomPath({ scheme: "file", path: "/diff/src/app.ts" }), null);
  assert.equal(roomPath({ scheme: "inmemory", path: "/workspace/src/app.ts" }), null);
  assert.equal(roomPath({ scheme: "file", path: "/workspaces/app.ts" }), null);
});
