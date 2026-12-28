import assert from "node:assert/strict";
import { test } from "node:test";

import { createBinaryFileAtPath, createFileAtPath, initDoc, rename } from "@codechatter/workspace-model";
import { createPage, restorePage, setPublished, trashPage, getPage } from "@codechatter/workspace-model/docs/pages-model";
import * as Y from "yjs";

import { publishedEntry, publishedPage } from "./published-page.js";

const hash = (letter: string) => letter.repeat(64);
type Node = string | { text: string; marks: Record<string, unknown> } | [name: string, attrs: Record<string, unknown>, ...children: Node[]];

/** Blocks into a page as the editor keeps them. */
function write(parent: Y.XmlFragment | Y.XmlElement, nodes: Node[]) {
  for (const node of nodes) {
    if (Array.isArray(node)) {
      const [name, attrs, ...children] = node;
      const element = new Y.XmlElement(name);
      parent.push([element]);
      for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, value as string);
      write(element, children);
    } else {
      const text = new Y.XmlText();
      parent.push([text]);
      if (typeof node === "string") text.insert(0, node);
      else text.insert(0, node.text, node.marks);
    }
  }
}

function room() {
  const index = new Y.Doc();
  const files = new Y.Doc();
  initDoc(files, "blank", [{ path: "src/app.ts", content: "" }]);
  const parent = createPage(index, { title: "Handbook", createdBy: "u-ana" });
  const id = createPage(index, { title: "Setting up", icon: "🚀", parentId: parent, createdBy: "u-ana" });
  setPublished(index, id, true);
  return { index, files, parent, id, token: getPage(index, id)!.publishToken! };
}
async function read({ index, files, id, token }: ReturnType<typeof room>, nodes: Node[]) {
  const page = new Y.Doc();
  write(page.getXmlFragment("content"), nodes);
  let asked = 0;
  const shown = await publishedPage(publishedEntry(index, id, token)!, page, index, async () => ((asked += 1), files));
  return { ...shown, asked };
}

test("only its own token opens a page, while it's published and neither it nor the page above it is in the bin", () => {
  const { index, id, parent, token } = room();
  assert.equal(publishedEntry(index, id, token)?.id, id);
  assert.equal(publishedEntry(index, id, "0".repeat(32)), null);
  assert.equal(publishedEntry(index, id, ""), null);
  assert.equal(publishedEntry(index, parent, token), null, "the page above it isn't published");
  assert.equal(publishedEntry(index, "nothing", token), null);
  trashPage(index, parent);
  assert.equal(publishedEntry(index, id, token), null);
  restorePage(index, parent);
  assert.ok(publishedEntry(index, id, token));
  setPublished(index, id, false);
  assert.equal(publishedEntry(index, id, token), null);
  setPublished(index, id, true);
  assert.equal(publishedEntry(index, id, token), null, "published again, it has a new link");
});

test("words keep how they look; a comment, an address inside the app and a script's address don't come", async () => {
  const { blocks, title, icon, asked } = await read(room(), [
    ["heading", { level: 2 }, "Start"],
    ["paragraph", {}, "Read ", { text: "this", marks: { bold: {}, "comment--abc": { threadId: "t-1" } } }, { text: "site", marks: { link: { href: "https://example.com/a" } } }, ["hardBreak", {}], ["inlineMath", { tex: "x^2" }]],
    ["paragraph", {}, { text: "room", marks: { link: { href: "/rooms/ABC123" } } }, { text: "run", marks: { link: { href: "javascript:alert(1)" } } }],
  ]);
  assert.deepEqual([title, icon, asked], ["Setting up", "🚀", 0]);
  assert.deepEqual(blocks, [
    { kind: "heading", level: 2, content: [{ text: "Start" }] },
    { kind: "paragraph", content: [{ text: "Read " }, { text: "this", bold: true }, { text: "site", href: "https://example.com/a" }, { newLine: true }, { tex: "x^2" }] },
    { kind: "paragraph", content: [{ text: "room" }, { text: "run" }] },
  ]);
});

test("every block that holds others, and nothing that only the editor needs", async () => {
  const line = (text: string): Node => ["paragraph", { blockId: "b-1", ranBy: "u-ana" }, text];
  const { blocks } = await read(room(), [
    ["blockquote", {}, line("q")],
    ["callout", { kind: "warning" }, line("c")],
    ["toggle", { id: "t" }, ["toggleSummary", {}, "more"], ["toggleBody", {}, line("b")]],
    ["orderedList", { start: 3 }, ["listItem", {}, line("three")]],
    ["taskList", {}, ["taskItem", { checked: true }, line("done")], ["taskItem", { checked: false }, line("not yet")]],
    ["codeBlock", { language: "python", blockId: "y:1:2" }, "print(1)"],
    ["codeBlock", { language: "math" }, "a+b"],
    ["table", {}, ["tableRow", {}, ["tableHeader", { colspan: 2 }, line("h")]]],
    ["horizontalRule", {}],
    ["somethingNew", { secret: "s3" }, line("its words")],
  ]);
  const p = (text: string) => [{ kind: "paragraph", content: [{ text }] }];
  assert.deepEqual(blocks, [
    { kind: "quote", blocks: p("q") },
    { kind: "callout", warning: true, blocks: p("c") },
    { kind: "toggle", summary: [{ text: "more" }], blocks: p("b") },
    { kind: "numbers", start: 3, items: [p("three")] },
    { kind: "tasks", items: [{ done: true, blocks: p("done") }, { done: false, blocks: p("not yet") }] },
    { kind: "code", language: "python", code: "print(1)" },
    { kind: "maths", tex: "a+b" },
    { kind: "table", rows: [[{ heading: true, columns: 2, rows: 1, blocks: p("h") }]] },
    { kind: "line" },
    ...p("its words"),
  ]);
});

test("links to pages and files are only their names, as they are now", async () => {
  const one = room();
  const file = createFileAtPath(one.files, "docs/plan.md", "");
  rename(one.files, file, "road.md");
  const { blocks } = await read(one, [["paragraph", {}, ["wikiLink", { kind: "page", target: one.parent, label: "old" }], ["wikiLink", { kind: "file", target: file, path: "docs/plan.md" }], ["wikiLink", { kind: "page", target: "gone", label: "Gone page" }]]]);
  assert.deepEqual(blocks, [{ kind: "paragraph", content: [{ mention: "Handbook" }, { mention: "docs/road.md" }, { mention: "Gone page" }] }]);
});

test("a picture is the file as it is now, the one that was put there once it's gone, and never a file that isn't one", async () => {
  const one = room();
  const picture = createBinaryFileAtPath(one.files, "logo.png", { sha256: hash("a"), size: 3, type: "image/png" });
  const drawing = createFileAtPath(one.files, "logo.svg", "<svg xmlns='http://www.w3.org/2000/svg'/>");
  const code = createFileAtPath(one.files, "secret.ts", "const inside = 1");
  const { blocks, asked } = await read(one, [
    ["roomImage", { fileId: picture, sha256: hash("b"), alt: "Our logo", width: 40 }],
    ["roomImage", { fileId: drawing, sha256: null, alt: "" }],
    ["roomImage", { fileId: "gone", sha256: hash("c"), alt: "" }],
    ["roomImage", { fileId: code, sha256: null, alt: "" }],
    ["roomImage", { fileId: null, sha256: "../../x", alt: "" }],
  ]);
  assert.equal(asked, 1);
  assert.deepEqual(blocks, [
    { kind: "picture", file: hash("a"), svg: null, alt: "Our logo", width: 40 },
    { kind: "picture", file: null, svg: "<svg xmlns='http://www.w3.org/2000/svg'/>", alt: "", width: null },
    { kind: "picture", file: hash("c"), svg: null, alt: "", width: null },
  ]);
});
