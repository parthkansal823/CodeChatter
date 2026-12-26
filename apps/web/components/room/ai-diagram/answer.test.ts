/** Reading a diagram out of an AI answer, asking again, and naming its file. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { diagramFrom, diagramPath, repairQuestion } from "./answer";

describe("diagramFrom", () => {
  it("takes the mermaid block, whatever is said around it", () => {
    assert.equal(diagramFrom("Here you go:\n\n```mermaid\nflowchart TD\n  A --> B\n```\n\nHope that helps!"), "flowchart TD\n  A --> B");
    assert.equal(diagramFrom("```js\nrun()\n```\n```mermaid\r\ngraph LR\r\nA-->B\r\n```"), "graph LR\nA-->B");
  });
  it("forgives a block with no name, and no block at all", () => {
    assert.equal(diagramFrom("```\nsequenceDiagram\nA->>B: hi\n```"), "sequenceDiagram\nA->>B: hi");
    assert.equal(diagramFrom("%% login\nflowchart TD\nA-->B"), "%% login\nflowchart TD\nA-->B");
  });
  it("reads half an answer as it streams", () => {
    assert.equal(diagramFrom("```mermaid\nflowchart TD\n  A --"), "flowchart TD\n  A --");
    assert.equal(diagramFrom("```mermaid\n"), null);
    assert.equal(diagramFrom("```mer"), null);
  });
  it("finds nothing in an answer with no diagram", () => {
    assert.equal(diagramFrom("I can't draw that."), null);
    assert.equal(diagramFrom("```python\nprint(1)\n```"), null);
    assert.equal(diagramFrom("Pie charts are nice"), null);
    assert.equal(diagramFrom(""), null);
  });
});

describe("repairQuestion", () => {
  it("passes on what went wrong and where", () => {
    assert.match(repairQuestion({ message: "Expected an arrow.", line: 3 }), /line 3\): Expected an arrow\./);
    assert.match(repairQuestion(null), /no Mermaid diagram/);
  });
});

describe("diagramPath", () => {
  const none = () => false;
  it("names the file after what was asked, short and safe", () => {
    assert.equal(diagramPath("How a user signs up & pays: the café way, step by step", none), "diagrams/how-a-user-signs-up-pays.mmd");
    assert.equal(diagramPath("../../etc/passwd", none), "diagrams/etc-passwd.mmd");
    assert.equal(diagramPath("orders.ts", none), "diagrams/orders-ts.mmd");
    assert.equal(diagramPath("लॉगिन", none).endsWith(".mmd"), true);
    assert.equal(diagramPath("!!!", none), "diagrams/diagram.mmd");
    assert.equal(diagramPath("x".repeat(200), none), `diagrams/${"x".repeat(40)}.mmd`);
  });
  it("never takes another file's name", () => {
    const files = new Set(["diagrams/login.mmd", "diagrams/login-2.mmd"]);
    assert.equal(diagramPath("Login", (path) => files.has(path)), "diagrams/login-3.mmd");
  });
});
