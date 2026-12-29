/** Which room a copied picture is from, as this browser remembers it for the paste. */
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

import { copiedFrom, rememberPictures } from "./copied-pictures";

const store = new Map<string, string>();
let full = false;
Object.assign(globalThis, {
  localStorage: {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (full) throw new Error("QuotaExceededError");
      store.set(key, value);
    },
  },
});
beforeEach(() => {
  store.clear();
  full = false;
});

const image = (fileId: string, sha256: string | null = "a".repeat(64)) => ({ fileId, path: `art/${fileId}.png`, sha256, type: "image/png", alt: "", width: null });
const HOUR = 3600 * 1000;

test("a picture is known by its file and its bytes, with the room and its bytes now", () => {
  rememberPictures("ROOM01", [{ image: image("one"), sha256: "b".repeat(64), svg: null }], 1000);
  assert.deepEqual(copiedFrom(image("one"), 2000), { room: "ROOM01", sha256: "b".repeat(64), svg: null, at: 1000 });
  // What a web page made up isn't something copied here.
  assert.equal(copiedFrom(image("two"), 2000), null);
  assert.equal(copiedFrom(image("one", "c".repeat(64)), 2000), null);
});

test("copied again from another room, it's that one's", () => {
  rememberPictures("ROOM01", [{ image: image("one"), sha256: null, svg: "<svg/>" }], 1000);
  rememberPictures("ROOM02", [{ image: image("one"), sha256: null, svg: null }], 2000);
  assert.equal(copiedFrom(image("one"), 3000)?.room, "ROOM02");
});

test("it's forgotten after a day, and only the last ones are kept", () => {
  rememberPictures("ROOM01", [{ image: image("old"), sha256: null, svg: null }], 0);
  assert.ok(copiedFrom(image("old"), 23 * HOUR));
  assert.equal(copiedFrom(image("old"), 25 * HOUR), null);
  rememberPictures("ROOM01", Array.from({ length: 80 }, (_, at) => ({ image: image(`many-${at}`), sha256: null, svg: null })), 1000);
  assert.equal(copiedFrom(image("many-0"), 2000), null);
  assert.ok(copiedFrom(image("many-79"), 2000));
  assert.equal(Object.keys(JSON.parse([...store.values()][0]!)).length, 60);
});

test("a drawing too long to keep is fetched as it was stored", () => {
  rememberPictures("ROOM01", [{ image: image("big"), sha256: "a".repeat(64), svg: "x".repeat(100_001) }], 1000);
  assert.deepEqual(copiedFrom(image("big"), 2000), { room: "ROOM01", sha256: "a".repeat(64), svg: null, at: 1000 });
});

test("storage that's full, or holds something else, is nothing remembered", () => {
  full = true;
  rememberPictures("ROOM01", [{ image: image("one"), sha256: null, svg: null }], 1000);
  assert.equal(copiedFrom(image("one"), 2000), null);
  for (const text of ["not JSON", "null", "[1]", '{"one:":3}', '{"one:":{"room":5}}']) {
    store.set("cc-copied-pictures", text);
    assert.equal(copiedFrom(image("one", null), 2000), null);
  }
});
