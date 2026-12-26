/** The room summary as a chat message: Markdown to plain lines, code kept, the first line and the length. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { MAX_MESSAGE_LENGTH, SendMessageInput } from "@codechatter/contracts";

import { plainSummary, summaryMessage } from "./summary-to-chat";

describe("plainSummary", () => {
  it("turns headings, bold, italics, links and quotes into plain text, and keeps lists", () => {
    assert.equal(
      plainSummary("## What changed ##\n\n* **Ana** edited *orders.ts*\n+ _Ben_ ran it\n1. First\n   - inside\n> quoted\n\n---\n\n[the docs](https://x.dev/a) and [https://x.dev](https://x.dev)"),
      "What changed\n\n- Ana edited orders.ts\n- Ben ran it\n1. First\n   - inside\nquoted\n\nthe docs (https://x.dev/a) and https://x.dev",
    );
  });
  it("leaves code alone, inline and in blocks", () => {
    assert.equal(plainSummary("Use `**kwargs` and `a_b_c` in snake_case_name, 2 * 3 * 4"), "Use `**kwargs` and `a_b_c` in snake_case_name, 2 * 3 * 4");
    assert.equal(plainSummary("~~~py\n# not a heading\nx = **y\n\n\n\nz\n~~~\n**done**"), "```py\n# not a heading\nx = **y\n\n\n\nz\n```\ndone");
  });
  it("closes a block the answer never closed", () => {
    assert.equal(plainSummary("```js\nrun()"), "```js\nrun()\n```");
  });
});

describe("summaryMessage", () => {
  it("says what it is first", () => {
    assert.deepEqual(summaryMessage("All quiet.", { period: "Last hour", name: " Ana  B " }), { body: "Room summary, last hour, asked by Ana B\n\nAll quiet.", cut: false });
    assert.match(summaryMessage("x", { name: "Ana" }).body, /^Room summary, asked by Ana\n/);
  });
  it("fits the chat, says when it was cut, and closes the code it cut through", () => {
    for (const long of ["word ".repeat(2000), `\`\`\`\n${"let a = 1;\n".repeat(900)}\`\`\``, "😀".repeat(4000), `${"- a line\n".repeat(700)}`]) {
      const { body, cut } = summaryMessage(long, { period: "Last day", name: "Ana" });
      assert.equal(cut, true);
      assert.ok(body.length <= MAX_MESSAGE_LENGTH && body.length > MAX_MESSAGE_LENGTH - 500, String(body.length));
      assert.ok(body.endsWith("…\n(Cut to fit the chat.)"));
      assert.equal(body.split("\n").filter((line) => line.startsWith("```")).length % 2, 0);
      assert.doesNotThrow(() => encodeURIComponent(body)); // no half of an emoji
      assert.ok(SendMessageInput.safeParse({ roomId: "E2ETST", body, clientId: crypto.randomUUID() }).success);
    }
  });
});
