import { describe, expect, it } from "vitest";

import { PageLink, publishedFiles, withoutSecrets, type PublishedPage } from "./published.js";
import { REMOVED_SECRET } from "./secrets.js";

const hash = (letter: string) => letter.repeat(64);
const key = ["gh", "p_", "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8"].join("");
const page: PublishedPage = {
  title: "Setting up",
  icon: "",
  updatedAt: 1,
  blocks: [
    { kind: "paragraph", content: [{ text: "Use " }, { text: key, code: true }, { text: "the console", href: `https://example.com/?token=${key}` }, { text: "docs", href: "https://example.com/docs" }] },
    { kind: "toggle", summary: [{ text: "More" }], blocks: [{ kind: "picture", file: hash("a"), svg: null, alt: "", width: null }] },
    { kind: "bullets", items: [[{ kind: "picture", file: hash("b"), svg: null, alt: "", width: 50 }]] },
    { kind: "tasks", items: [{ done: true, blocks: [{ kind: "picture", file: hash("c"), svg: null, alt: "", width: null }] }] },
    { kind: "table", rows: [[{ heading: true, columns: 1, rows: 1, blocks: [{ kind: "picture", file: hash("d"), svg: null, alt: "", width: null }] }]] },
    { kind: "picture", file: null, svg: `<svg><text>${key}</text></svg>`, alt: "", width: null },
    { kind: "code", language: "bash", code: `export GITHUB_TOKEN=${key}\nnpm start` },
  ],
};

describe("a published page", () => {
  it("knows its pictures wherever they are, and no other file", () => {
    expect([...publishedFiles(page.blocks)]).toEqual([hash("a"), hash("b"), hash("c"), hash("d")]);
  });

  it("goes out without keys, in words, code, links or drawings", () => {
    const safe = withoutSecrets(page);
    expect(JSON.stringify(safe)).not.toContain(key);
    expect(safe.blocks[0]).toEqual({ kind: "paragraph", content: [{ text: "Use " }, { text: REMOVED_SECRET, code: true }, { text: "the console" }, { text: "docs", href: "https://example.com/docs" }] });
    expect(JSON.stringify(safe.blocks.at(-1))).toContain("npm start");
    expect(safe.blocks.at(-2)).toMatchObject({ svg: `<svg><text>${REMOVED_SECRET}</text></svg>` });
    // The hashes are addresses of pictures, and stay.
    expect(publishedFiles(safe.blocks)).toEqual(publishedFiles(page.blocks));
  });

  it("only reads a link that's whole", () => {
    const good = { roomId: "ABC123", pageId: "01a2b849-9ab1-7249-ba01-433b4ff0b494", token: "0123456789abcdef0123456789abcdef" };
    expect(PageLink.safeParse(good).success).toBe(true);
    for (const bad of [{ token: "" }, { token: `${good.token}0` }, { pageId: "../pages" }, { pageId: "a:b" }, { roomId: "ABC" }]) expect(PageLink.safeParse({ ...good, ...bad }).success).toBe(false);
  });
});
