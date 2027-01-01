/** Pictures, formulas and code blocks: how a page writes them in Markdown, and how they're found in it. */
import { describe, expect, it } from "vitest";
import * as Y from "yjs";

import { blockIdFromYType, codeBlocksById } from "./fragment.js";
import { imageFromHtml, imageMarkdown, pageImage } from "./images.js";
import { toMarkdown, type DocNode, type Resolve } from "./markdown.js";
import { MATHS_CLOSE, MATHS_OPEN, mathsAsCode, mathsIn } from "./maths.js";

const SHA = "a".repeat(64);
const resolve: Resolve = { pageTitle: () => null, filePath: (id) => (id === "f1" ? "docs/images/new name (1).png" : null) };
const text = (value: string): DocNode => ({ type: "text", text: value });
const paragraph = (...content: DocNode[]): DocNode => ({ type: "paragraph", content });
const page = (...content: DocNode[]) => toMarkdown("T", { content }, resolve).slice("# T\n\n".length);
const picture = (attrs: object): DocNode => ({ type: "roomImage", attrs });
const span = (tex: string) => `\`${MATHS_OPEN}${tex}${MATHS_CLOSE}\``;

describe("bold text in Markdown", () => {
  const bold = (value: string): DocNode => ({ type: "text", text: value, marks: [{ type: "bold" }] });

  it("keeps the spaces at its ends outside the stars", () => {
    expect(page(paragraph(text("a"), bold("  very  big \t"), text("b")))).toBe("a  **very  big** \tb\n");
    expect(page(paragraph(text("a"), bold("  "), text("b")))).toBe("a  b\n");
  });

  it("is written quickly, however many spaces are in it: an export runs where everyone's documents do", () => {
    const started = process.threadCpuUsage().user;
    page(paragraph(bold(`a${" ".repeat(200_000)}b`)));
    expect((process.threadCpuUsage().user - started) / 1000).toBeLessThan(500);
  });
});

describe("a picture in Markdown", () => {
  it("is a link to the room's file, where it is now", () => {
    expect(page(picture({ fileId: "f1", path: "old.png", alt: "A [small] cat" }))).toBe("![A \\[small\\] cat](docs/images/new%20name%20%281%29.png)\n");
    expect(page(picture({ fileId: "gone", path: "old.png", alt: "" }))).toBe("![](old.png)\n");
  });

  it("with a width is an <img>, and nothing in its words can end the tag", () => {
    const markdown = page(picture({ fileId: "f1", alt: '"><script>alert(1)</script>', width: 50 }));
    expect(markdown).toBe('<img src="docs/images/new%20name%20%281%29.png" alt="&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;" width="50%">\n');
    expect(imageFromHtml(markdown)).toEqual({ src: "docs/images/new%20name%20%281%29.png", alt: '"><script>alert(1)</script>', width: 50 });
  });

  it("isn't there until someone chooses a file", () => {
    expect(page(paragraph(text("a")), picture({ alt: "later" }), paragraph(text("b")))).toBe("a\n\nb\n");
  });

  it("is where whoever writes the Markdown says it is", () => {
    expect(toMarkdown("T", { content: [picture({ fileId: "f1", alt: "x" })] }, { ...resolve, image: ({ fileId }) => `../files/${fileId}.png` })).toContain("![x](../files/f1.png)");
  });

  it("keeps nothing odd from the shared page", () => {
    expect(pageImage({ sha256: "../../etc", width: 5000, alt: { a: 1 }, path: 7 })).toEqual({ fileId: null, path: null, sha256: null, type: null, alt: "", width: null });
    expect(pageImage({ sha256: SHA, width: "75" })).toMatchObject({ sha256: SHA, width: 75 });
  });

  it("is found in an <img> somebody else wrote, but not in other HTML", () => {
    expect(imageFromHtml("<img width='30%' alt='x' src='a.png' />")).toEqual({ src: "a.png", alt: "x", width: 30 });
    expect(imageFromHtml('<img src="a.png" width="300" data-src="b">')).toEqual({ src: "a.png", alt: "", width: null });
    for (const html of ["<p>x</p>", '<img alt="no address">', '<img src="a"><script></script>']) expect(imageFromHtml(html), html).toBeNull();
    expect(imageMarkdown("a.png", "two\nlines", null)).toBe("![two lines](a.png)");
  });
});

describe("plain words", () => {
  it("stay words, whatever they look like", () => {
    for (const [words, written] of [["# not a heading", "\\# not a heading"], ["- no list", "\\- no list"], ["1. no list", "1\\. no list"], ["> no quote", "\\> no quote"], ["---", "\\---"], ["a <b>tag</b> &lt; 3 < 4", "a \\<b>tag\\</b> \\&lt; 3 < 4"], ["#tag and C-3", "#tag and C-3"], ["-5 degrees", "-5 degrees"]] as const)
      expect(page(paragraph(text(words))), words).toBe(`${written}\n`);
  });
});

describe("maths in Markdown", () => {
  it("is between dollars, and plain dollars are escaped when they could be read as maths", () => {
    expect(page(paragraph(text("so "), { type: "inlineMath", attrs: { tex: "a_1 \\times\n b" } }))).toBe("so $a_1 \\times b$\n");
    expect(page({ type: "codeBlock", attrs: { language: "math" }, content: [text("\\frac{a}{b}")] })).toBe("$$\n\\frac{a}{b}\n$$\n");
    expect(page({ type: "codeBlock", attrs: { language: "math" }, content: [text("\\text{$$}")] })).toBe("```math\n\\text{$$}\n```\n");
    expect(page(paragraph(text("it's $5")))).toBe("it's $5\n");
    expect(page(paragraph(text("type $x$")))).toBe("type \\$x\\$\n");
  });

  it("is turned into code before parsing, so Markdown leaves it alone", () => {
    expect(mathsAsCode("so $a_1 \\{b\\}$, and $$x*y*z$$.")).toBe(`so ${span("a_1 \\{b\\}")}, and ${span("x*y*z")}.`);
    expect(mathsIn(`${MATHS_OPEN}a_1${MATHS_CLOSE}`)).toBe("a_1");
    expect(mathsIn("plain")).toBeNull();
    expect(mathsAsCode("$a`b$")).toBe(`\`\`${MATHS_OPEN}a\`b${MATHS_CLOSE}\`\``);
  });

  it("isn't money, escaped dollars or anything in code", () => {
    for (const line of ["$5 and $10", "it costs $5 or 10$ here", "cd $HOME/$USER now", "$a,$b", "a $ b $ c", "\\$x\\$", "`$x$` and ``$`y$``", "$20,000 to $30,000", "$$", "```sh\necho $a$b\n$$\n```", "~~~\n$x$\n~~~"]) expect(mathsAsCode(line), line).toBe(line);
  });

  it("makes a block of $$, in lists and quotes too", () => {
    expect(mathsAsCode("a\n\n$$\n\\sum_i\n$$\n\nb")).toBe("a\n\n```math\n\\sum_i\n```\n\nb");
    expect(mathsAsCode("- $$\n  x\n  $$")).toBe("- ```math\n  x\n  ```");
    expect(mathsAsCode("> $$\n> x\n> $$")).toBe("> ```math\n> x\n> ```");
    expect(mathsAsCode("$$ a+b $$")).toBe("```math\na+b\n```");
    expect(mathsAsCode("$$\nnever closed")).toBe("$$\nnever closed");
  });
});

describe("code blocks", () => {
  it("keep their blank lines, and a fence longer than any inside", () => {
    expect(page({ type: "codeBlock", attrs: { language: "python" }, content: [text("a = 1\n\n\n\nb = 2")] })).toBe("```python\na = 1\n\n\n\nb = 2\n```\n");
    expect(page({ type: "codeBlock", attrs: { language: "md" }, content: [text("````\nx\n````")] })).toBe("`````md\n````\nx\n````\n`````\n");
  });

  it("are found by their id, or by their place in the document before they have one", () => {
    const doc = new Y.Doc();
    const fragment = doc.getXmlFragment("content");
    const code = (value: string, id?: string) => {
      const element = new Y.XmlElement("codeBlock");
      element.insert(0, [new Y.XmlText(value)]);
      element.setAttribute("language", "python");
      if (id) element.setAttribute("blockId", id);
      return element;
    };
    const quote = new Y.XmlElement("blockquote");
    const old = code("print(2)");
    quote.insert(0, [old]);
    fragment.insert(0, [code("print(1)", "one"), quote]);
    expect(codeBlocksById(fragment, "one")).toEqual([{ language: "python", code: "print(1)" }]);
    const place = blockIdFromYType(old);
    expect(codeBlocksById(fragment, place)).toEqual([{ language: "python", code: "print(2)" }]);
    // Once it has an id, only that finds it: another block can't take its place.
    old.setAttribute("blockId", "two");
    expect(codeBlocksById(fragment, place)).toEqual([]);
    fragment.insert(0, [code("evil()", "two")]);
    expect(codeBlocksById(fragment, "two")).toHaveLength(2);
    expect(codeBlocksById(fragment, "")).toEqual([]);
  });
});
