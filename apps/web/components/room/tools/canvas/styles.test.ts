/** Shared design styles: effective values, portable appearance, exports and two-peer merge safety. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as Y from "yjs";
import { expandInstances, virtualId, withOverrides } from "@codechatter/workspace-model/canvas/components";
import { exportSvg, shapeCss, styleCssNames, type ExportContext } from "@codechatter/workspace-model/canvas/export";
import { parseShape } from "@codechatter/workspace-model/canvas/shape";
import { validStyleName, validStyleValue, type SharedStyle } from "@codechatter/workspace-model/canvas/styles";
import { Editor, type ClipboardPayload } from "./editor";

const SKY = "var(--p-3)", IRIS = "var(--p-2)";
const measure = (text: string, font: { size: number }) => text.length * font.size * 0.5;
const setup = (doc = new Y.Doc(), readOnly = false) => new Editor(doc, "design", measure, readOnly);
const rect = (e: Editor, x = 0) => e.create("rect", { x, y: 10, w: 80, h: 50 });
const colour = (e: Editor, value = SKY, name = "Brand blue") => e.createStyle(name, "colour", value)!;
const sync = (a: Editor, b: Editor) => { for (let n = 0; n < 3; n++) { Y.applyUpdate(b.doc, Y.encodeStateAsUpdate(a.doc)); Y.applyUpdate(a.doc, Y.encodeStateAsUpdate(b.doc)); } };
const close = (...es: Editor[]) => es.forEach((e) => { e.destroy(); e.doc.destroy(); });
const context = (e: Editor): ExportContext => ({ shapes: expandInstances(e.store.all()), styles: e.store.styles(), measure, resolve: (v) => v === SKY ? "sky-colour" : v === IRIS ? "iris-colour" : v, fonts: { sans: "sans-serif", note: "monospace" } });
const valueOf = (e: Editor, id: string) => e.store.styles().get(id)?.value;

describe("shared design styles", () => {
  it("reads old designs with null style links and font-size-derived leading", () => {
    const e = setup(), id = rect(e); assert.equal(e.store.styles().size, 0);
    for (const slot of ["fillStyle", "strokeStyle", "textStyle"] as const) assert.equal(e.get(id)![slot], null);
    assert.equal(parseShape("old", { type: "text", fontSize: 30 }).lineHeight, 39); close(e);
  });
  it("validates names, typed values and declaration-safe colours", () => {
    assert.ok(validStyleName("  Brand blue  ")); assert.ok(!validStyleName(" ")); assert.ok(!validStyleName("x".repeat(121)));
    assert.ok(validStyleValue("colour", SKY)); assert.ok(validStyleValue("colour", ["#", "aabbcc"].join(""))); assert.ok(!validStyleValue("colour", "red; background: url(secret)"));
    assert.ok(!validStyleValue("text", { fontSize: NaN, fontWeight: 400, lineHeight: 20 })); assert.ok(!validStyleValue("text", { fontSize: 16, fontWeight: 400 }));
    const e = setup(); assert.equal(e.createStyle(" ", "colour", SKY), null); assert.equal(e.createStyle("Broken", "text", "red"), null); assert.equal(e.styles.size, 0); close(e);
  });
  it("applies and changes a style without rewriting any linked shape record", () => {
    const e = setup(), a = rect(e), b = rect(e, 120), style = colour(e); e.applyStyle([a, b], "fillStyle", style);
    const before = JSON.stringify(e.map.toJSON()); let writes = 0; const observer = () => writes++; e.map.observeDeep(observer);
    e.updateStyle(style, { value: IRIS }); e.map.unobserveDeep(observer);
    assert.equal(e.get(a)!.fill, IRIS); assert.equal(e.get(b)!.fill, IRIS); assert.equal(e.get(a)!.fillStyle, style);
    assert.equal(JSON.stringify(e.map.toJSON()), before); assert.equal(writes, 0); close(e);
  });
  it("keeps fill and stroke independent and rejects mismatched text styles", () => {
    const e = setup(), id = rect(e), fill = colour(e), stroke = colour(e, IRIS, "Outline"), text = e.createStyle("Body", "text", { fontSize: 20, fontWeight: 600, lineHeight: 30 })!;
    e.applyStyle([id], "fillStyle", fill); e.applyStyle([id], "strokeStyle", stroke); e.applyStyle([id], "fillStyle", text); e.applyStyle([id], "textStyle", text);
    assert.equal(e.get(id)!.fill, SKY); assert.equal(e.get(id)!.stroke, IRIS); assert.equal(e.get(id)!.fillStyle, fill); assert.equal(e.get(id)!.strokeStyle, stroke); assert.equal(e.get(id)!.textStyle, null); close(e);
  });
  it("makes and applies a style in one undo step", () => {
    const e = setup(), a = rect(e), b = rect(e, 120); e.update(a, { fill: SKY }); e.undoManager.clear();
    const style = e.makeStyle([a, b], "fillStyle", "  Shared blue  ")!; assert.equal(e.store.styles().get(style)!.name, "Shared blue"); assert.equal(e.get(b)!.fill, SKY); assert.equal(e.undoManager.undoStack.length, 1);
    e.undo(); assert.equal(e.store.styles().size, 0); assert.equal(e.get(a)!.fillStyle, null); assert.equal(e.get(a)!.fill, SKY);
    e.redo(); assert.equal(e.store.styles().size, 1); assert.equal(e.get(b)!.fill, SKY); close(e);
  });
  it("detaches to the latest effective value and stops following", () => {
    const e = setup(), id = rect(e), style = colour(e); e.applyStyle([id], "fillStyle", style); e.updateStyle(style, { value: IRIS }); e.detachStyle([id], "fillStyle");
    assert.equal(e.get(id)!.fillStyle, null); assert.equal(e.map.get(id)!.get("fill"), IRIS); e.updateStyle(style, { value: SKY }); assert.equal(e.get(id)!.fill, IRIS); close(e);
  });
  it("deletes used styles preserving the latest value even on locked shapes", () => {
    const e = setup(), a = rect(e), b = rect(e, 120), style = colour(e); e.applyStyle([a, b], "fillStyle", style); e.update(b, { locked: true }); e.updateStyle(style, { value: IRIS }); e.undoManager.clear(); e.deleteStyle(style);
    assert.equal(e.store.styles().has(style), false); for (const id of [a, b]) { assert.equal(e.get(id)!.fill, IRIS); assert.equal(e.map.get(id)!.get("fillStyle"), null); }
    assert.equal(e.styles.get(style)!.get("deletedValue"), IRIS); assert.equal(e.undoManager.undoStack.length, 1); e.undo(); assert.equal(e.store.styles().has(style), true); assert.equal(e.get(a)!.fillStyle, style); close(e);
  });
  it("notifies an unused catalog edit without changing unrelated shape snapshots", () => {
    const e = setup(), id = rect(e), style = colour(e), before = e.get(id), catalog = e.store.styles(); let notices = 0; const off = e.store.subscribeAny(() => notices++);
    e.updateStyle(style, { name: "Renamed" }); off(); assert.equal(e.get(id), before); assert.ok(notices > 0); assert.notEqual(e.store.styles(), catalog); assert.equal(e.store.styles(), e.store.styles()); assert.equal(e.store.styles().get(style)!.name, "Renamed"); close(e);
  });
  it("derives styled text and group bounds with no shape writes", () => {
    const e = setup(), text = e.create("text", { text: "abcd\nxy", fontSize: 16, x: 10, y: 20 }), other = rect(e, 100); e.select([text, other]); const group = e.groupSelection()!;
    const style = e.createStyle("Title", "text", { fontSize: 32, fontWeight: 700, lineHeight: 44 })!; e.applyStyle([text], "textStyle", style); const before = JSON.stringify(e.map.toJSON());
    e.updateStyle(style, { value: { fontSize: 40, fontWeight: 500, lineHeight: 52 } }); assert.equal(e.get(text)!.fontSize, 40); assert.equal(e.get(text)!.lineHeight, 52); assert.equal(e.get(text)!.w, 82); assert.equal(e.get(text)!.h, 104); assert.ok(e.get(group)!.h >= 104); assert.equal(JSON.stringify(e.map.toJSON()), before); close(e);
  });
  it("manual font changes detach while retaining current effective size and leading", () => {
    const e = setup(), id = e.create("text", { text: "body" }), style = e.createStyle("Body", "text", { fontSize: 20, fontWeight: 400, lineHeight: 28 })!;
    e.applyStyle([id], "textStyle", style); e.updateStyle(style, { value: { fontSize: 34, fontWeight: 500, lineHeight: 46 } }); e.update(id, { fontWeight: 700 });
    assert.equal(e.get(id)!.textStyle, null); assert.equal(e.get(id)!.fontWeight, 700); assert.equal(e.get(id)!.fontSize, 34); assert.equal(e.get(id)!.lineHeight, 46); close(e);
  });
  it("protects locked targets and read-only commands while reading remote values", () => {
    const e = setup(), id = rect(e), style = colour(e); e.update(id, { locked: true }); e.applyStyle([id], "fillStyle", style); assert.equal(e.get(id)!.fillStyle, null);
    const doc = new Y.Doc(); Y.applyUpdate(doc, Y.encodeStateAsUpdate(e.doc)); const viewer = setup(doc, true), before = Y.encodeStateAsUpdate(viewer.doc);
    assert.equal(viewer.createStyle("No", "colour", SKY), null); viewer.applyStyle([id], "fillStyle", style); viewer.deleteStyle(style); viewer.updateStyle(style, { value: IRIS }); assert.deepEqual(Y.encodeStateAsUpdate(viewer.doc), before);
    e.updateStyle(style, { value: IRIS }); sync(e, viewer); assert.equal(valueOf(viewer, style), IRIS); close(e, viewer);
  });
  it("detaches appearance across documents without importing style records", () => {
    const a = setup(), b = setup(), id = rect(a), style = colour(a); a.applyStyle([id], "fillStyle", style); a.updateStyle(style, { value: IRIS });
    const [copy] = b.paste(a.copyPayload([id])!, { x: 0, y: 0 }); assert.equal(b.get(copy!)!.fill, IRIS); assert.equal(b.get(copy!)!.fillStyle, null); assert.equal(b.styles.size, 0); assert.equal(a.get(id)!.fillStyle, style); close(a, b);
  });
  it("copies standalone instances across designs as expanded styled descendants", () => {
    const a = setup(), b = setup(), main = a.create("frame", { component: true, w: 200, h: 120 }), child = a.create("rect", { parentId: main, w: 50, h: 40 }), style = colour(a);
    a.applyStyle([main, child], "fillStyle", style); a.updateStyle(style, { value: IRIS }); const instance = a.create("instance", { instanceOf: main, x: 300 }); const [copy] = b.paste(a.copyPayload([instance])!, { x: 0, y: 0 });
    assert.equal(b.get(copy!)!.type, "frame"); assert.equal(b.get(copy!)!.fill, IRIS); const children = [...b.store.all().values()].filter((s) => s.parentId === copy); assert.equal(children.length, 1); assert.equal(children[0]!.fill, IRIS); assert.equal(children[0]!.fillStyle, null); close(a, b);
  });
  it("survives malformed optional clipboard expansion fields", () => {
    const a = setup(), b = setup(), id = rect(a), payload = a.copyPayload([id])!;
    for (const broken of [5, null, [null, false, 3, {}, { id: "" }]]) assert.doesNotThrow(() => b.paste({ ...payload, detachedShapes: broken } as unknown as ClipboardPayload, { x: 0, y: 0 })); close(a, b);
  });
  it("follows component styles while explicit overrides remove link metadata", () => {
    const e = setup(), main = e.create("frame", { component: true, w: 200, h: 100 }), child = e.create("rect", { parentId: main, w: 50, h: 30 }), style = colour(e); e.applyStyle([main, child], "fillStyle", style);
    const instance = e.create("instance", { instanceOf: main, x: 250 }); e.updateStyle(style, { value: IRIS }); const expanded = expandInstances(e.store.all()); assert.equal(expanded.get(instance)!.fill, IRIS); assert.equal(expanded.get(instance)!.fillStyle, style); assert.equal(expanded.get(virtualId(instance, child))!.fill, IRIS);
    const overridden = withOverrides(e.get(child)!, { [child]: { fill: SKY } }); assert.equal(overridden.fill, SKY); assert.equal(overridden.fillStyle, null); close(e);
  });
  it("exports resolved colour, text leading and self-contained CSS style variables", () => {
    const e = setup(), id = rect(e), style = colour(e); e.applyStyle([id], "fillStyle", style); const text = e.create("text", { text: "a\nb", y: 100 }), type = e.createStyle("Body", "text", { fontSize: 24, fontWeight: 600, lineHeight: 36 })!;
    e.applyStyle([text], "textStyle", type); e.updateStyle(style, { value: IRIS }); const ctx = context(e), svg = exportSvg([id, text], ctx)!.svg;
    assert.match(svg, /fill="iris-colour"/); assert.match(svg, /font-size="24"/); assert.match(svg, /font-weight="600"/); assert.match(svg, /y="118"/); assert.match(svg, /y="154"/);
    const css = shapeCss(e.get(id)!, ctx); assert.match(css, /--brand-blue: iris-colour;/); assert.match(css, /background: var\(--brand-blue\)/); const typeCss = shapeCss(e.get(text)!, ctx); assert.match(typeCss, /--body-line-height: 36px/); assert.match(typeCss, /font-size: var\(--body-size\)/); close(e);
  });
  it("copies instance CSS from the main frame style and dimensions", () => {
    const e = setup(), main = e.create("frame", { component: true, w: 240, h: 140 }), style = colour(e); e.applyStyle([main], "fillStyle", style); const instance = e.create("instance", { instanceOf: main }), css = shapeCss(e.get(instance)!, context(e));
    assert.match(css, /width: 240px/); assert.match(css, /height: 140px/); assert.match(css, /background: var\(--brand-blue\)/); close(e);
  });
  it("copies invisible styled text as transparent CSS", () => {
    const e = setup(), text = e.create("text", { text: "hidden" }), style = colour(e, "none", "Invisible"); e.applyStyle([text], "fillStyle", style); const css = shapeCss(e.get(text)!, context(e));
    assert.match(css, /--invisible: transparent/); assert.match(css, /color: var\(--invisible\)/); assert.match(exportSvg([text], context(e))!.svg, /fill="none"/); close(e);
  });
  it("names Unicode, numeric, duplicate and text-suffix CSS variables deterministically", () => {
    const entries: SharedStyle[] = [{ id: "a", name: "Bränd blue", kind: "colour", value: SKY }, { id: "b", name: "Brand blue", kind: "colour", value: IRIS }, { id: "c", name: "123", kind: "colour", value: SKY }, { id: "d", name: "Body", kind: "text", value: { fontSize: 16, fontWeight: 400, lineHeight: 21 } }, { id: "e", name: "Body size", kind: "colour", value: SKY }, { id: "f", name: "你好", kind: "colour", value: SKY }];
    const names = styleCssNames(new Map(entries.map((s) => [s.id, s]))), reversed = styleCssNames(new Map([...entries].reverse().map((s) => [s.id, s])));
    assert.deepEqual(names, reversed); assert.equal(names.get("a"), "--brand-blue"); assert.equal(names.get("b"), "--brand-blue-2"); assert.equal(names.get("c"), "--style-123"); assert.equal(names.get("f"), "--style"); assert.notEqual(names.get("e"), names.get("d") + "-size");
  });
});


describe("shared style peer merges", () => {
  for (const reverse of [false, true]) {
    it("a concurrent styled shape follows the peer colour edit, merge order " + reverse, () => {
      const a = setup(), b = setup(), style = colour(a); sync(a, b);
      a.updateStyle(style, { value: IRIS });
      const id = b.create("rect", { fillStyle: style, x: 120 });
      assert.equal(b.map.get(id)!.get("fill"), SKY);
      if (reverse) sync(b, a); else sync(a, b);
      for (const e of [a, b]) { assert.equal(e.get(id)!.fill, IRIS); assert.equal(e.get(id)!.fillStyle, style); }
      close(a, b);
    });

    it("deletion concurrent with applying retains the last colour and clears links, merge order " + reverse, () => {
      const a = setup(), b = setup(), style = colour(a), id = rect(a); sync(a, b);
      a.deleteStyle(style); b.applyStyle([id], "fillStyle", style);
      if (reverse) sync(b, a); else sync(a, b);
      for (const e of [a, b]) { assert.equal(e.get(id)!.fill, SKY); assert.equal(e.map.get(id)!.get("fillStyle"), null); assert.equal(e.store.styles().has(style), false); }
      close(a, b);
    });

    it("frozen deletion value wins over an unseen edit and late apply, merge order " + reverse, () => {
      const a = setup(), b = setup(), style = colour(a), id = rect(a); sync(a, b);
      a.deleteStyle(style); b.updateStyle(style, { value: IRIS }); b.applyStyle([id], "fillStyle", style);
      if (reverse) sync(b, a); else sync(a, b);
      for (const e of [a, b]) { assert.equal(e.get(id)!.fill, SKY); assert.equal(e.map.get(id)!.get("fillStyle"), null); assert.equal(e.styles.get(style)!.get("deletedValue"), SKY); }
      close(a, b);
    });
  }

  it("keeps an unknown raw link until its independent catalog update arrives", () => {
    const seed = setup(), maker = setup(), applier = setup(), receiver = setup(); const id = rect(seed);
    sync(seed, maker); sync(seed, applier); sync(seed, receiver);
    const style = colour(maker); const catalogUpdate = Y.encodeStateAsUpdate(maker.doc, Y.encodeStateVector(seed.doc));
    sync(maker, applier); applier.applyStyle([id], "fillStyle", style);
    const applyUpdate = Y.encodeStateAsUpdate(applier.doc, Y.encodeStateVector(maker.doc));
    Y.applyUpdate(receiver.doc, applyUpdate);
    assert.equal(receiver.map.get(id)!.get("fillStyle"), style); assert.equal(receiver.get(id)!.fill, SKY);
    Y.applyUpdate(receiver.doc, catalogUpdate); assert.equal(receiver.get(id)!.fillStyle, style);
    maker.updateStyle(style, { value: IRIS }); sync(maker, receiver); assert.equal(receiver.get(id)!.fill, IRIS);
    close(seed, maker, applier, receiver);
  });

  it("read-only startup derives a tombstone fallback without mutating the document", () => {
    const doc = new Y.Doc();
    doc.getMap<Y.Map<unknown>>("styles").set("gone", new Y.Map<unknown>(Object.entries({ id: "gone", name: "Gone", kind: "colour", value: SKY, deleted: true, deletedValue: IRIS })));
    doc.getMap<Y.Map<unknown>>("shapes").set("shape", new Y.Map<unknown>(Object.entries({ type: "rect", fill: SKY, fillStyle: "gone" })));
    const before = Y.encodeStateAsUpdate(doc); const viewer = setup(doc, true);
    assert.equal(viewer.get("shape")!.fill, IRIS); assert.equal(viewer.get("shape")!.fillStyle, null);
    assert.deepEqual(Y.encodeStateAsUpdate(doc), before); assert.equal(viewer.map.get("shape")!.get("fillStyle"), "gone");
    const editableDoc = new Y.Doc(); Y.applyUpdate(editableDoc, before); const editor = setup(editableDoc);
    assert.equal(editor.map.get("shape")!.get("fillStyle"), null); assert.equal(editor.map.get("shape")!.get("fill"), IRIS);
    close(viewer, editor);
  });

  it("local undo does not overwrite a later peer edit to the same style", () => {
    const a = setup(), b = setup(), id = rect(a), style = colour(a); a.applyStyle([id], "fillStyle", style); sync(a, b); a.undoManager.clear();
    a.updateStyle(style, { value: IRIS }); sync(a, b); b.updateStyle(style, { value: "var(--p-4)" }); sync(a, b);
    a.undo(); sync(a, b); assert.equal(valueOf(a, style), "var(--p-4)"); assert.equal(a.get(id)!.fill, "var(--p-4)"); assert.equal(b.get(id)!.fill, "var(--p-4)"); close(a, b);
  });

  it("undoing creation preserves a peer's later value through a durable tombstone and redo", () => {
    const a = setup(), b = setup(), style = colour(a); sync(a, b);
    const id = rect(b); b.applyStyle([id], "fillStyle", style); b.updateStyle(style, { value: IRIS }); sync(a, b);
    assert.equal(a.get(id)!.fill, IRIS); a.undo(); sync(a, b);
    assert.ok(a.styles.has(style)); assert.equal(a.styles.get(style)!.get("deleted"), true); assert.equal(a.store.styles().has(style), false);
    for (const e of [a, b]) { assert.equal(e.get(id)!.fill, IRIS); assert.equal(e.map.get(id)!.get("fillStyle"), null); }
    a.redo(); sync(a, b); assert.equal(valueOf(a, style), IRIS); assert.equal(b.get(id)!.fill, IRIS); close(a, b);
  });
});


describe("shared style history boundaries", () => {
  it("an unrelated undo cannot overwrite another peer's frozen deletion value", () => {
    const adoc = new Y.Doc(); adoc.clientID = 9000;
    const bdoc = new Y.Doc(); bdoc.clientID = 1000;
    const a = setup(adoc), b = setup(bdoc), id = rect(a), style = colour(a);
    a.applyStyle([id], "fillStyle", style); sync(a, b);
    a.updateStyle(style, { value: IRIS }); a.change(() => { rect(a, 200); }); a.undo();
    b.deleteStyle(style); sync(a, b);
    for (const e of [a, b]) { assert.equal(e.styles.get(style)!.get("deletedValue"), SKY); assert.equal(e.get(id)!.fill, SKY); assert.equal(e.get(id)!.fillStyle, null); }
    close(a, b);
  });
  it("redo ignores malformed non-map style records", () => {
    const e = setup(); colour(e); e.undo();
    e.styles.set("invalid", "old record" as unknown as Y.Map<unknown>);
    assert.doesNotThrow(() => e.redo()); close(e);
  });
  it("redoing deletion keeps the current value after a peer edits the restored style", () => {
    const a = setup(), b = setup(), id = rect(a), style = colour(a);
    a.applyStyle([id], "fillStyle", style); sync(a, b);
    a.deleteStyle(style); a.undo(); sync(a, b);
    b.updateStyle(style, { value: IRIS }); sync(a, b); a.redo(); sync(a, b);
    for (const e of [a, b]) { assert.equal(e.get(id)!.fill, IRIS); assert.equal(e.get(id)!.fillStyle, null); assert.equal(e.styles.get(style)!.get("deletedValue"), IRIS); }
    close(a, b);
  });
  it("undoing Make a style keeps a peer's current colour on the original shape", () => {
    const a = setup(), b = setup(), id = rect(a), style = a.makeStyle([id], "fillStyle", "Brand")!;
    sync(a, b); b.updateStyle(style, { value: IRIS }); sync(a, b);
    a.undo(); sync(a, b);
    for (const e of [a, b]) { assert.equal(e.get(id)!.fill, IRIS); assert.equal(e.get(id)!.fillStyle, null); assert.equal(e.store.styles().has(style), false); }
    a.redo(); sync(a, b); assert.equal(a.get(id)!.fill, IRIS); assert.equal(a.get(id)!.fillStyle, style); a.updateStyle(style, { value: SKY }); sync(a, b); assert.equal(b.get(id)!.fill, SKY); close(a, b);
  });
});


it("redo keeps its links when a peer sees each change as it happens, as the live server sends them", () => {
  const a = setup(), b = setup(), id = rect(a);
  // Like the collab server: every change goes over on its own, at once, both ways.
  a.doc.on("update", (update: Uint8Array, origin: unknown) => { if (origin !== b) Y.applyUpdate(b.doc, update, a); });
  b.doc.on("update", (update: Uint8Array, origin: unknown) => { if (origin !== a) Y.applyUpdate(a.doc, update, b); });
  sync(a, b);
  const style = a.makeStyle([id], "fillStyle", "Brand")!;
  b.updateStyle(style, { value: IRIS });
  a.undo();
  for (const e of [a, b]) { assert.equal(e.get(id)!.fillStyle, null); assert.equal(e.get(id)!.fill, IRIS); }
  a.redo();
  for (const e of [a, b]) { assert.equal(e.get(id)!.fillStyle, style); assert.equal(e.get(id)!.fill, IRIS); }
  b.deleteStyle(style);
  for (const e of [a, b]) { assert.equal(e.store.styles().has(style), false); assert.equal(e.get(id)!.fillStyle, null); assert.equal(e.get(id)!.fill, IRIS); }
  close(a, b);
});

it("moving one shape does not measure other shapes' styled text again", () => {
  let measured = 0;
  const e = new Editor(new Y.Doc(), "design", (text, font) => { measured++; return measure(text, font); });
  const box = rect(e), text = e.create("text", { x: 0, y: 0, text: "Heading" });
  const style = e.makeStyle([text], "textStyle", "Heading")!;
  measured = 0;
  for (let x = 1; x <= 20; x++) e.update(box, { x });
  assert.equal(measured, 0);
  e.updateStyle(style, { value: { fontSize: 32, fontWeight: 700, lineHeight: 40 } });
  assert.equal(e.get(text)!.fontSize, 32); assert.ok(measured > 0); close(e);
});

it("Make a style undo restores an earlier style binding and redo relinks the new style", () => {
  const e = setup(), id = rect(e), oldStyle = colour(e, SKY, "Original");
  e.applyStyle([id], "fillStyle", oldStyle);
  const style = e.makeStyle([id], "fillStyle", "Replacement")!;
  e.doc.transact(() => e.styles.get(style)!.set("value", IRIS), "peer");
  e.undo(); assert.equal(e.get(id)!.fillStyle, oldStyle); assert.equal(e.get(id)!.fill, SKY);
  e.redo(); assert.equal(e.get(id)!.fillStyle, style); assert.equal(e.get(id)!.fill, IRIS);
  e.updateStyle(style, { value: SKY }); assert.equal(e.get(id)!.fill, SKY); close(e);
});
