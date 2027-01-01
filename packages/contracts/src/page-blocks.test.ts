import { describe, expect, it } from "vitest";

import { pageBlocks, type PageNode } from "./page-blocks.js";

const lookup = { mention: (attrs: Record<string, unknown>) => `the ${String(attrs.kind)}`, picture: () => null };
const words = (text: string, marks?: PageNode["marks"]): PageNode => ({ type: "text", text, marks });

describe("pageBlocks", () => {
  it("keeps what's in a block, and only what's needed to draw it", () => {
    const nodes: PageNode[] = [
      { type: "heading", attrs: { level: 2, blockId: "b1" }, content: [words("Plan")] },
      { type: "paragraph", content: [words("See ", [{ type: "comment", attrs: { threadId: "t1" } }]), { type: "wikiLink", attrs: { kind: "page", target: "p1" } }] },
      { type: "codeBlock", attrs: { language: "math" }, content: [words("a^2")] },
      { type: "toggle", attrs: { open: false }, content: [{ type: "toggleSummary", content: [words("More")] }, { type: "toggleBody", content: [{ type: "paragraph", content: [words("inside")] }] }] },
    ];
    expect(pageBlocks(nodes, lookup)).toEqual([
      { kind: "heading", level: 2, content: [{ text: "Plan" }] },
      { kind: "paragraph", content: [{ text: "See " }, { mention: "the page" }] },
      { kind: "maths", tex: "a^2" },
      { kind: "toggle", summary: [{ text: "More" }], blocks: [{ kind: "paragraph", content: [{ text: "inside" }] }] },
    ]);
  });

  it("only links to addresses outside the app, and none that run anything", () => {
    const link = (href: unknown) => pageBlocks([{ type: "paragraph", content: [words("here", [{ type: "link", attrs: { href } }])] }], lookup);
    expect(link("https://example.com/a")).toEqual([{ kind: "paragraph", content: [{ text: "here", href: "https://example.com/a" }] }]);
    for (const href of ["javascript:alert(1)", "/room/ABC234", "https://", 7, null]) expect(link(href)).toEqual([{ kind: "paragraph", content: [{ text: "here" }] }]);
  });

  it("leaves out a picture that isn't one", () => {
    const picture: PageNode = { type: "roomImage", attrs: { fileId: "f1" } };
    expect(pageBlocks([picture], lookup)).toEqual([]);
    expect(pageBlocks([picture], { ...lookup, picture: () => ({ kind: "line" }) })).toEqual([{ kind: "line" }]);
  });

  it("has no empty lines above the first words or below the last, and keeps the ones between", () => {
    const empty: PageNode = { type: "paragraph" };
    const line = (text: string): PageNode => ({ type: "paragraph", content: [words(text)] });
    const shown = (...nodes: PageNode[]) => pageBlocks(nodes, lookup).map((block) => (block.kind === "paragraph" ? block.content.length : block.kind));
    expect(shown(empty, empty, line("a"), empty, line("b"), empty)).toEqual([1, 0, 1]);
    expect(shown(empty, { type: "horizontalRule" }, empty)).toEqual(["line"]);
    expect(shown(empty, empty)).toEqual([]);
  });

  it("isn't stopped by blocks inside blocks without end, or numbers that aren't any", () => {
    let deep: PageNode = { type: "paragraph", content: [words("deep")] };
    for (let i = 0; i < 2000; i++) deep = { type: "blockquote", content: [deep] };
    expect(JSON.stringify(pageBlocks([deep], lookup))).not.toContain("deep");
    expect(pageBlocks([{ type: "heading", attrs: { level: "9" } }, { type: "orderedList", attrs: { start: -4 } }, { type: "madeUp", content: [words("still here")] }], lookup)).toEqual([
      { kind: "heading", level: 3, content: [] },
      { kind: "numbers", start: 1, items: [] },
      { kind: "paragraph", content: [{ text: "still here" }] },
    ]);
  });
});
