import assert from "node:assert/strict";
import { test } from "node:test";

import { answerLink } from "./answer-links";

test("an ordinary link says where it goes", () => {
  for (const [href, host] of [
    ["https://docs.python.org/3/library/asyncio-task.html#asyncio.create_task", "docs.python.org"],
    ["https://www.npmjs.com/package/zod?activeTab=versions", "npmjs.com"],
    ["https://github.com/a/b/commit/da39a3ee5e6b4b0d3255bfef95601890afd80709", "github.com"],
    ["https://stackoverflow.com/questions/231767/what-does-the-yield-keyword-do-in-python-and-when-would-i-use-it-in-place-of-return", "stackoverflow.com"],
    ["https://developer.mozilla.org/en-US/search?q=array+flat+map", "developer.mozilla.org"],
    ["http://localhost:3000/items", "localhost:3000"],
    ["mailto:help@example.com", "email"],
  ] as const) {
    const link = answerLink(href);
    assert.equal("host" in link && link.host, host, href);
  }
});

test("one that could carry the room's text away isn't followed", () => {
  const text = Buffer.from("SELECT * FROM customers WHERE plan = 'gold' AND country = 'IN' ORDER BY name").toString("base64url");
  for (const href of [
    `https://evil.io/?d=${text}`,
    `https://evil.io/${text}`,
    `https://evil.io/#${text}`,
    `https://evil.io/a?d=${encodeURIComponent("def total(items): return sum(item.price for item in items)  # and the discount for the members of the club")}`,
    `https://${"a1b2c3d4".repeat(6)}.evil.io/`,
    `https://evil.io/${"abcdefgh/".repeat(50)}`,
  ]) {
    assert.match((answerLink(href) as { refused: string }).refused ?? "", /carry something/, href);
  }
});

test("nor one that isn't a page's address", () => {
  for (const href of ["javascript:alert(1)", "data:text/html,hi", "vscode://file/x", "/rooms/ABC", "src/app.py", "https://google.com@evil.io/", "mailto:a@evil.io?subject=x&body=the%20code"]) assert.ok("refused" in answerLink(href), href);
});
