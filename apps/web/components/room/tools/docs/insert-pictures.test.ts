/** Pictures inside what's pasted, and one that comes from another room a moment after the words around it. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { Schema, type Node as ProseMirrorNode } from "@tiptap/pm/model";
import { EditorState } from "@tiptap/pm/state";

import { picturesIn, settlePicture, withPictures } from "./insert-pictures";
import type { PictureFile } from "./pictures";

const NONE = { default: null };
const schema = new Schema({
  nodes: {
    doc: { content: "block+" },
    text: { group: "inline" },
    paragraph: { group: "block", content: "inline*" },
    toggle: { group: "block", content: "block+" },
    roomImage: { group: "block", atom: true, attrs: { fileId: NONE, path: NONE, sha256: NONE, type: NONE, alt: { default: "" }, width: NONE, blockId: NONE } },
  },
});
const SHA = "a".repeat(64);
const image = (fileId: string, more = {}) => schema.node("roomImage", { fileId, path: `art/${fileId}.png`, sha256: SHA, type: "image/png", alt: fileId, width: 50, blockId: `block-${fileId}`, ...more });
const p = (text: string) => schema.node("paragraph", null, schema.text(text));
const doc = (...nodes: ProseMirrorNode[]) => schema.node("doc", null, nodes);
const HERE: PictureFile = { fileId: "here", path: "docs/images/one.png", sha256: "b".repeat(64), type: "image/png" };

test("every picture is found, however deep", () => {
  const found = picturesIn(doc(p("a"), image("one"), schema.node("toggle", null, [p("b"), image("two")])).content);
  assert.deepEqual(found.map(({ fileId, alt, width }) => [fileId, alt, width]), [["one", "one", 50], ["two", "two", 50]]);
});

test("one that's here under another name is that file, with its own words and width, and the rest is as it was", () => {
  const whole = doc(p("before"), schema.node("toggle", null, [image("one"), p("inside")]), image("two"));
  const slice = whole.slice(3, whole.content.size);
  const changed = withPictures(slice, ({ fileId }) => (fileId === "one" ? HERE : null));
  assert.deepEqual([changed.openStart, changed.openEnd, changed.size], [slice.openStart, slice.openEnd, slice.size]);
  assert.equal(changed.content.textBetween(0, changed.content.size, "|"), slice.content.textBetween(0, slice.content.size, "|"));
  const [one, two] = picturesIn(changed.content);
  assert.deepEqual(one, { ...HERE, alt: "one", width: 50 });
  assert.equal(two!.fileId, "two");
});

test("once it has come, it's that file wherever it was pasted, and isn't undone by itself", () => {
  const state = EditorState.create({ schema, doc: doc(image("one"), p("words"), image("other"), schema.node("toggle", null, [image("one", { alt: "Again" })])) });
  const transaction = settlePicture(state, picturesIn(state.doc.content)[0]!, HERE)!;
  assert.deepEqual(picturesIn(transaction.doc.content).map(({ fileId, alt }) => [fileId, alt]), [["here", "one"], ["other", "other"], ["here", "Again"]]);
  assert.equal(transaction.getMeta("addToHistory"), false);
  // Taken off the page while it was on its way.
  assert.equal(settlePicture(EditorState.create({ schema, doc: doc(p("words")) }), picturesIn(state.doc.content)[0]!, HERE), null);
});
