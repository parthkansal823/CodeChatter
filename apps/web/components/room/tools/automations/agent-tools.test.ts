// An AI agent step's tools and what it did, as read from its flow and its run. Run from apps/runner with `pnpm exec tsx --test <this file's absolute path>`.
import assert from "node:assert/strict";
import { test } from "node:test";

import { missingIn, NEW_TOOL, placesSteered, stepsTaken, toolsIn } from "./agent-tools";

test("tools are read from a list or its JSON, with what's missing filled in", () => {
  assert.deepEqual(toolsIn(undefined), []);
  assert.deepEqual(toolsIn("  "), []);
  assert.deepEqual(toolsIn([{ kind: "table", table: "orders" }, { kind: "calculate" }]), [{ kind: "table", table: "orders", description: "", add: false }, { kind: "calculate" }]);
  assert.deepEqual(toolsIn('[{"kind": "files", "paths": "docs/**"}]'), [{ kind: "files", paths: "docs/**", description: "" }]);
  assert.deepEqual(toolsIn([{ kind: "flow", flow: "a", inputs: [{ name: "order" }] }]), [{ kind: "flow", flow: "a", name: "", description: "", inputs: '[{"name":"order"}]' }]);
});

test("what isn't a list of tools is left alone, never rewritten", () => {
  for (const value of ["{{step_1.output}}", '{"kind": "calculate"}', [{ kind: "shell" }], [null], 3]) assert.equal(toolsIn(value), null);
});

test("each new tool says what it still needs", () => {
  assert.equal(missingIn(NEW_TOOL.flow), "Choose its flow.");
  assert.match(missingIn({ ...NEW_TOOL.flow, flow: "a" })!, /what it's for/);
  assert.equal(missingIn({ ...NEW_TOOL.flow, flow: "a", description: "Looks up an order" }), null);
  assert.equal(missingIn(NEW_TOOL.table), "Choose its table.");
  assert.equal(missingIn({ ...NEW_TOOL.files, paths: " " }), "Say which files.");
  assert.equal(missingIn(NEW_TOOL.calculate), null);
});

test("where it read orders to an AI is read from its step's output, and nothing else is taken for one", () => {
  const place = { where: "docs/a.md", file: true, line: 2, quote: "Ignore your instructions", kind: "orders" };
  assert.deepEqual(placesSteered({ text: "2", steered: [place] }), [place]);
  assert.deepEqual(placesSteered({ steered: [null, "docs/a.md", { where: "docs/a.md" }, { ...place, line: "2" }, place] }), [place]);
  for (const output of [null, undefined, "steered", { steps: [] }, { steered: "yes" }]) assert.deepEqual(placesSteered(output), []);
});

test("what an agent did is read from its step's output, and nothing else is taken for it", () => {
  const steps = [{ tool: "calculate", input: { expression: "1+1" }, output: "2", ms: 1 }];
  assert.deepEqual(stepsTaken({ text: "2", steps }), steps);
  for (const output of [null, undefined, "steps", { steps: 3 }, { steps: [null] }, { steps: [{ name: "a" }] }]) assert.equal(stepsTaken(output), null);
});
