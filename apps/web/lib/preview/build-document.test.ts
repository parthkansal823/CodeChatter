/** Which of the room's files an HTML page's addresses mean, for its preview. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { resolvePath } from "./build-document";

test("addresses are read from the page's folder", () => {
  for (const [from, href, expected] of [
    ["index.html", "style.css", "style.css"],
    ["site/pages/a.html", "b.css", "site/pages/b.css"],
    ["site/pages/a.html", "./b.css", "site/pages/b.css"],
    ["site/pages/a.html", "../b.css", "site/b.css"],
    ["site/pages/a.html", "/b.css", "b.css"],
    ["index.html", "app.js?v=3#top", "app.js"],
    ["index.html", "a//b.js", "a/b.js"],
  ] as const) assert.equal(resolvePath(from, href), expected, `${href} in ${from}`);
});

test("names with spaces and other letters are found as they're written in an address", () => {
  assert.equal(resolvePath("index.html", "my%20styles.css"), "my styles.css");
  assert.equal(resolvePath("index.html", "caf%C3%A9.svg"), "café.svg");
  assert.equal(resolvePath("index.html", "100%.css"), "100%.css");
});

test("other sites, data and anchors aren't the room's files", () => {
  for (const href of ["https://example.com/a.css", "//cdn.example.com/a.js", "data:text/css,a{}", "blob:abc", "mailto:a@example.com", "javascript:alert(1)", "#top", "", "?a=1"]) assert.equal(resolvePath("index.html", href), null, href);
});

test("a page can't climb out of the room", () => {
  assert.equal(resolvePath("a/index.html", "../../../../etc/passwd"), "etc/passwd");
  assert.equal(resolvePath("a/index.html", "..%2F..%2F..%2Fsecret.txt"), "secret.txt");
});
