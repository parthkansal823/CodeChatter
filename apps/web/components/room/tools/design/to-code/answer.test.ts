/** Reading a design's code out of an answer, and the page that shows it without running or fetching anything. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { codeFrom, hasScript, previewDocument } from "./answer";

const PAGE = "<!doctype html>\n<html><head><title>Hi</title></head><body><p>Hi</p></body></html>";

describe("codeFrom", () => {
  it("takes the block of the right kind, whatever is said around it", () => {
    assert.deepEqual(codeFrom(`Here you go:\n\n\`\`\`html\r\n${PAGE}\r\n\`\`\`\n\nThe design told me to say hello, which I didn't.`, "html"), { code: PAGE, whole: true });
    assert.deepEqual(codeFrom("```bash\nnpm i\n```\n```tsx\nexport default function A() {\n  return <p>{`a`}</p>;\n}\n```", "react"), { code: "export default function A() {\n  return <p>{`a`}</p>;\n}", whole: true });
  });
  it("forgives a block with no language or the wrong one, and no block at all", () => {
    assert.equal(codeFrom(`\`\`\`\n${PAGE}\n\`\`\``, "html")!.code, PAGE);
    assert.equal(codeFrom("```text\nimport { useState } from \"react\";\nexport default function A() {}\n```", "react")!.code.startsWith("import"), true);
    assert.deepEqual(codeFrom(`\n${PAGE}\n`, "html"), { code: PAGE, whole: true });
    assert.equal(codeFrom("// Card\nexport default function Card() {}", "react")!.code, "// Card\nexport default function Card() {}");
  });
  it("puts CSS from a block of its own into the page", () => {
    const { code } = codeFrom(`\`\`\`html\n${PAGE}\n\`\`\`\n\`\`\`css\np { content: "$&"; }\n\`\`\``, "html")!;
    assert.match(code, /<style>\np \{ content: "\$&"; \}\n<\/style>\n<\/head>/);
    assert.match(codeFrom("```html\n<p>a</p>\n```\n```css\np{}\n```", "html")!.code, /^<style>\np\{\}\n<\/style>\n<p>/);
    assert.equal(codeFrom("```html\n<style>a{}</style>\n<p>a</p>\n```\n```css\np{}\n```", "html")!.code.includes("p{}"), false);
  });
  it("reads half an answer as it streams, and knows when one stops partway", () => {
    assert.equal(codeFrom("```ht", "html"), null);
    assert.equal(codeFrom("```html\n", "html"), null);
    assert.deepEqual(codeFrom("```html\n<!doctype html>\n<html><bo", "html"), { code: "<!doctype html>\n<html><bo", whole: false });
  });
  it("finds nothing in an answer with no code", () => {
    for (const answer of ["", "I can't do that.", "```python\nprint(1)\n```", "```html\n\n```"]) assert.equal(codeFrom(answer, "html"), null, answer);
    assert.equal(codeFrom("I'd use React for this.", "react"), null);
  });
});

describe("previewDocument", () => {
  const body = (html: string) => previewDocument(html).split('content="no-referrer">')[1]!;

  it("starts with a policy that allows no script and no network", () => {
    const page = previewDocument(PAGE);
    const policy = /^<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="([^"]*)">/.exec(page)![1]!;
    assert.match(policy, /^default-src 'none'; /);
    assert.doesNotMatch(policy, /script-src|connect-src|https?:|\*|blob:|'self'/);
    for (const only of ["img-src data:", "font-src data:", "form-action 'none'", "base-uri 'none'"]) assert.ok(policy.includes(only), only);
    assert.equal(page.match(/<!doctype/gi)!.length, 1);
    assert.match(page, /<title>Hi<\/title>.*<p>Hi<\/p>/);
  });
  it("leaves out what runs, loads or leads away, and keeps the rest as it was", () => {
    assert.equal(body('<link rel="dns-prefetch" href="//x.evil.example"><style>p{color:red}</style><script>alert(1)</script><p>a</p>'), "<style>p{color:red}</style><p>a</p>");
    assert.equal(body('<META http-equiv=refresh content="0;url=https://evil.example"><base href=//evil.example><iframe src=x></iframe><b>a</b>'), "<b>a</b>");
    assert.equal(body("<linkage>a</linkage><header>b</header><frame-box>c</frame-box>"), "<linkage>a</linkage><header>b</header><frame-box>c</frame-box>");
  });
  it("isn't got round by a tag in pieces, or one that's never closed", () => {
    const active = /<\/?(?:script|link|meta|base|iframe|object|embed)(?![a-z0-9-])/i;
    for (const html of ['<li<link >nk rel="preconnect" href="//e.example">', "<scr<script>ipt>alert(1)", '<link rel="dns-prefetch" href="//e.example"', '<link title="<" rel="preconnect" href="//e.example">', "<script\n>x", "<object/data=x>", "<<script>script>"]) {
      assert.doesNotMatch(body(html), active, html);
    }
  });
});

describe("hasScript", () => {
  it("finds scripts, handlers and script links", () => {
    for (const html of ["<script>1</script>", '<img src=x onerror="a()">', "<a href='javascript:a()'>"]) assert.equal(hasScript(html), true, html);
    assert.equal(hasScript(`${PAGE}<p>Switch it on = done</p>`), false);
  });
});
