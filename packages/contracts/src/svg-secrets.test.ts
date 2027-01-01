import { describe, expect, it } from "vitest";

import { REMOVED_SECRET } from "./secrets.js";
import { redactSvg } from "./svg-secrets.js";

// Put together here, so no scanner takes this file for a leak.
const key = ["gh", "p_", "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8"].join("");
const aws = ["AK", "IA", "Q7RT2MNB5XKW9PLZ"].join("");
const svg = (inside: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4">${inside}</svg>`;
/** What's left is still tags that open and close, with their quotes: enough to say it draws. */
const whole = (text: string) => {
  const open: string[] = [];
  for (const [, comment, close, name, , self] of text.matchAll(/(<!--[\s\S]*?-->)|<(\/?)([\w:]+)((?:\s+[\w:-]+="[^"<]*")*)\s*(\/?)>/g)) {
    if (comment || self) continue;
    if (!close) open.push(name!);
    else if (open.pop() !== name) return false;
  }
  return open.length === 0 && !/[<>]/.test(text.replace(/(<!--[\s\S]*?-->)|<(\/?)([\w:]+)((?:\s+[\w:-]+="[^"<]*")*)\s*(\/?)>/g, ""));
};

describe("a drawing's secrets", () => {
  it("leaves a drawing without any exactly as it is", () => {
    const drawing = svg(`<path d="M10 10c1.5-2.25 3.75 4.125 6-8.5z" fill="#ff6a13"/><text>Token &amp; key</text><!-- by Ana --><image href="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk"/>`);
    expect(redactSvg(drawing)).toBe(drawing);
    expect(redactSvg("")).toBe("");
  });

  it("takes them out of its words, comments and attributes, and it still draws", () => {
    const drawing = svg(
      `<title>${key}</title><!--token=${key}--><text x="1">use ${key}, then go</text><g data-key="${aws}" id="a"><text data-password="hunter22!x">API_KEY=${aws}</text></g><style>/* ${key} */ .a{fill:red}</style><a href="https://example.com/?t=${key}&amp;x=1"><rect width="1"/></a>`,
    );
    const safe = redactSvg(drawing);
    for (const secret of [key, aws, "hunter22"]) expect(safe).not.toContain(secret);
    expect(safe).toContain(`<text x="1">use ${REMOVED_SECRET}, then go</text>`);
    expect(safe).toContain(`<!--token=${REMOVED_SECRET}-->`);
    expect(safe).toContain(`data-key="${REMOVED_SECRET}" id="a"`);
    expect(safe).toContain(".a{fill:red}</style>");
    expect(whole(drawing)).toBe(true);
    expect(whole(safe)).toBe(true);
  });

  it("reads what's written with entities", () => {
    const safe = redactSvg(svg(`<text>&quot;password&quot;: &quot;Tr0ub4dor&#38;3&quot;, and &lt;b&gt;</text>`));
    expect(safe).not.toContain("Tr0ub4dor");
    expect(safe).toContain(`&quot;password&quot;: &quot;${REMOVED_SECRET}&quot;, and &lt;b&gt;</text>`);
    expect(redactSvg(svg(`<text>&#${key.charCodeAt(0)};${key.slice(1)} &#x7fffffff; &#9999999;</text>`))).not.toContain(key.slice(1));
  });

  it("takes out a private key whose lines are each a part of the drawing, and another key after it", () => {
    const lines = ["-----BEGIN RSA PRIVATE KEY-----", "MIIEowIBAAKCAQEA1234", "qwertyQWERTY5678", "-----END RSA PRIVATE KEY-----"];
    const safe = redactSvg(svg(`<text>${lines.map((line) => `<tspan x="0">${line}</tspan>`).join("\n")}</text><text>the end</text>`));
    for (const line of lines) expect(safe).not.toContain(line);
    expect(safe).toContain("<text>the end</text>");
    expect(whole(safe)).toBe(true);
    const one = redactSvg(svg(`<!-- ${lines.join("\n")} and ${key} -->`));
    expect(one).not.toContain("MIIEow");
    expect(one).not.toContain(key);
    expect(whole(one)).toBe(true);
    // One that never ends takes the words after it with it, and no tag.
    expect(whole(redactSvg(svg(`<!-- ${lines[0]} --><text>${lines[1]}</text>`)))).toBe(true);
  });

  it("isn't slow, or stopped, by a drawing that's broken or made to be", () => {
    const start = process.threadCpuUsage().user;
    expect(redactSvg(`<svg><text t="${key}`)).toBe(`<svg><text t="${REMOVED_SECRET}`);
    expect(redactSvg(`<svg><!-- ${key}`)).toBe(`<svg><!-- ${REMOVED_SECRET}`);
    for (const piece of ["<", "<a \"", "<!--", "&", "&#38;", "<a b='\"'>", `<![CDATA[`]) expect(redactSvg(`${piece.repeat(200_000)}${key}`)).not.toContain(key);
    expect((process.threadCpuUsage().user - start) / 1000).toBeLessThan(4000);
  });
});
