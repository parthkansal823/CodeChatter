import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { domOf, elementOf, seoOf, storageOf, vitalsOf } from "./page-said";

const seo = {
  url: "http://x/", title: "Shop", description: null, canonical: null, robots: null, lang: "en", viewport: null, charset: "UTF-8", favicon: null, headings: [{ level: 1, text: "Shop" }],
  images: { total: 1, withoutAlt: ["/a.png"] }, links: { total: 2, nofollow: 0, withoutText: 0, external: 1 }, openGraph: { "og:title": "Shop" }, twitter: {}, jsonLd: ["Product"], words: 12,
};
const element = { tag: "p", id: null, classes: ["a"], text: "Hi", selector: "p", size: { width: 1, height: 2 }, styles: { color: "red" }, attributes: [["title", "x"]], page: "/", source: { framework: "react", component: "App", file: "/src/App.tsx", line: 3, column: 1 } };
const node = (children: unknown[] = []) => ({ tag: "div", id: null, classes: [], text: "", children });
/** What any page can send instead: `parent.postMessage` takes anything. */
const ODD = [undefined, null, 1, "x", [], {}, { headings: "x" }, { root: null }, { root: {} }, { size: null }, { local: [["a", {}]] }];

describe("what a page in the room's browser says of itself", () => {
  it("is taken as the bridge sends it", () => {
    assert.deepEqual(seoOf(seo), seo);
    assert.deepEqual(elementOf(element), element);
    assert.deepEqual(storageOf({ local: [["theme", "dark"]], session: [], cookies: [] }), { local: [["theme", "dark"]], session: [], cookies: [] });
    assert.deepEqual(vitalsOf({ lcp: 12, lcpElement: null, cls: 0.1 }), { lcp: 12, lcpElement: null, cls: 0.1 });
    assert.deepEqual(vitalsOf({}), {});
    assert.deepEqual(domOf({ root: node([node(), node([node()])]), cut: false }), { root: node([node(), node([node()])]), cut: false });
  });

  it("is left out when it's anything else", () => {
    for (const said of ODD) {
      assert.equal(seoOf(said), null);
      assert.equal(elementOf(said), null);
      assert.equal(storageOf(said), null);
      assert.equal(domOf(said), null);
    }
    assert.equal(seoOf({ ...seo, title: { not: "text" } }), null);
    assert.equal(vitalsOf({ lcp: "slow" }), null);
  });

  it("keeps an element whose build says something odd of it, and a page's good parts", () => {
    assert.deepEqual(elementOf({ ...element, source: { ...element.source, component: { not: "text" } } })?.source, { ...element.source, component: null });
    assert.equal(elementOf({ ...element, source: "x" })?.source, null);
    assert.deepEqual(domOf({ root: node([null, { tag: 1 }, node()]), cut: 1 }), { root: node([node()]), cut: false });
  });

  it("doesn't follow a page's elements down for ever", () => {
    let deep = node();
    for (let i = 0; i < 5000; i += 1) deep = node([deep]);
    let found = domOf({ root: deep })?.root, depth = 0;
    for (; found; found = found.children[0]) depth += 1;
    assert.equal(depth, 60);
  });
});
