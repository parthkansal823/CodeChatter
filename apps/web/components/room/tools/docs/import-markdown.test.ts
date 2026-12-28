/** Markdown to a page and back: what the export writes, what GitHub does, and what a page must never take in. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { TableKit } from "@tiptap/extension-table";
import { getSchema, Node } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { toMarkdown, type DocNode, type Resolve } from "@codechatter/workspace-model/docs/markdown";

import { Callout } from "./extensions/callout";
import { InlineMath } from "./extensions/inline-math";
import { PageImageNode } from "./extensions/page-image";
import { Toggle, ToggleBody, ToggleSummary } from "./extensions/toggle";
import { fromMarkdown, type ImportLookup } from "./import-markdown";

const SHA = "b".repeat(64);
const WikiLink = Node.create({ name: "wikiLink", group: "inline", inline: true, atom: true, addAttributes: () => ({ kind: {}, target: {}, path: { default: null }, label: {} }) });
const schema = getSchema([StarterKit, TaskList, TaskItem.configure({ nested: true }), TableKit, Callout, Toggle, ToggleSummary, ToggleBody, WikiLink, InlineMath, PageImageNode]);

const CAT = { fileId: "f1", path: "docs/images/a cat.png", sha256: SHA, type: "image/png" };
const lookup: ImportLookup = {
  link: (text) => (text === "Runbook" ? { kind: "page", target: "p1", path: null, label: "Runbook" } : text === "src/app.ts" ? { kind: "file", target: "f2", path: "src/app.ts", label: "src/app.ts" } : null),
  picture: (src) => (decodeURIComponent(src) === CAT.path ? CAT : null),
};
const resolve: Resolve = { pageTitle: () => "Runbook", filePath: (id) => (id === "f1" ? CAT.path : "src/app.ts") };

/** What the editor would hold: checked against its schema, so nothing it can't have gets into the shared page. */
function read(markdown: string) {
  const { title, doc } = fromMarkdown(markdown, lookup);
  const node = schema.nodeFromJSON(doc);
  node.check();
  return { title, doc: node.toJSON() as DocNode };
}
const types = (doc: DocNode) => (doc.content ?? []).map((node) => node.type);

const PAGE = `# A page

Some **bold**, _slanted_, ~~gone~~ and \`code\` with a [link](https://example.com/?a=1) to [[Runbook]] and [[src/app.ts]].\\
Next line, with $a_1 \\times \\{b\\}$ in it.

## Part

- One
  - Under it
- Two

3. Three
4. Four

- [x] Done
- [ ] Not yet

> Said by someone
>
> twice

> [!WARNING]
> Careful

<details>
<summary>More <strong>here</strong> &amp; $x^2$</summary>

Inside

\`\`\`mermaid
flowchart LR
  A --> B
\`\`\`

</details>

\`\`\`python
def f():
    return "$x$"



f()
\`\`\`

$$
\\frac{a}{b} \\\\
c
$$

![A \\[small\\] cat](docs/images/a%20cat.png)

<img src="docs/images/a%20cat.png" alt="Half" width="50%">

---

| Name | Value |
| --- | --- |
| **a** | 1<br>2 \\| 3 |
| $n$ |  |
`;

test("everything the export writes comes back as it was", () => {
  const { title, doc } = read(PAGE);
  assert.equal(title, "A page");
  assert.deepEqual(types(doc), ["paragraph", "heading", "bulletList", "orderedList", "taskList", "blockquote", "callout", "toggle", "codeBlock", "codeBlock", "roomImage", "roomImage", "horizontalRule", "table"]);
  assert.equal(toMarkdown(title!, doc, resolve), PAGE);
  // And once more, so nothing drifts.
  assert.deepEqual(read(toMarkdown(title!, doc, resolve)).doc, doc);
});

test("formulas, diagrams and pictures become the editor's own blocks", () => {
  const { doc } = read("$$ a+b $$\n\n```math\n\\pi\n```\n\n```Mermaid\npie\n```\n\ntext ![x](docs/images/a%20cat.png) more\n");
  const [first, second, third, before, picture, after] = doc.content!;
  assert.deepEqual([first!.attrs!.language, first!.content![0]!.text], ["math", "a+b"]);
  assert.deepEqual([second!.attrs!.language, second!.content![0]!.text], ["math", "\\pi"]);
  assert.deepEqual([third!.attrs!.language, third!.content![0]!.text], ["mermaid", "pie"]);
  assert.deepEqual([before!.type, picture!.type, after!.type], ["paragraph", "roomImage", "paragraph"]);
  assert.deepEqual({ ...picture!.attrs }, { ...CAT, alt: "x", width: null });
});

test("a picture from elsewhere is a link, never something the page loads", () => {
  const { doc } = read(`![Chart](https://spy.example/x.png)\n\n<img src="https://spy.example/y.png" alt="">\n\n![Local](other/z.png)\n\n![](data:image/png;base64,AAAA)\n\n[![Badge](https://spy.example/b.svg)](https://ci.example)`);
  assert.ok(!JSON.stringify(doc).includes("roomImage"));
  const [chart, tag, local, badge] = doc.content!;
  assert.deepEqual(chart!.content, [{ type: "text", text: "Chart", marks: [{ type: "link", attrs: chart!.content![0]!.marks![0]!.attrs }] }]);
  assert.equal(chart!.content![0]!.marks![0]!.attrs!.href, "https://spy.example/x.png");
  assert.equal(tag!.content![0]!.text, "https://spy.example/y.png");
  assert.equal(local!.content![0]!.text, "(Picture: Local)");
  assert.equal(badge!.content![0]!.text, "Badge");
});

test("links that aren't web links stay words, and links to the room's files are links to them", () => {
  const { doc } = read("[run](javascript:alert(1)) [app](./src/app.ts) [gone](other.md) [ref][r]\n\n[r]: https://example.com");
  const json = JSON.stringify(doc);
  assert.ok(!json.includes("javascript"));
  assert.ok(json.includes('"target":"f2"'));
  assert.ok(json.includes('"href":"https://example.com"'));
});

test("other Markdown reads sensibly: front matter, HTML, footnotes, deep headings, code in a list", () => {
  const { title, doc } = read("---\ntitle: x\n---\n<!-- hidden -->\n\n#### Deep\n\nA note[^1].\n\n[^1]: The note.\n\n<div align=\"center\">In a <b>div</b><script>alert(1)</script></div>\n\n- ```sh\n  ls\n  ```\n\n> [!TIP]\n> - a\n");
  assert.equal(title, null);
  assert.deepEqual(types(doc), ["heading", "paragraph", "paragraph", "paragraph", "bulletList", "callout"]);
  assert.equal(doc.content![0]!.attrs!.level, 3);
  assert.ok(!JSON.stringify(doc).includes("alert"));
  assert.ok(JSON.stringify(doc).includes("In a div"));
  assert.deepEqual(types(doc.content![4]!.content![0]!), ["paragraph", "codeBlock"]);
});

test("nothing at all is an empty page", () => {
  assert.deepEqual(read("").doc.content, [{ type: "paragraph" }]);
  assert.deepEqual(read("# Only a title"), { title: "Only a title", doc: { type: "doc", content: [{ type: "paragraph" }] } });
  assert.deepEqual(types(read("<details>\n<summary>Never closed</summary>\n\nx").doc), ["paragraph", "paragraph"]);
});
