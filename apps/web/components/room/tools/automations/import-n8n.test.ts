// Importing n8n's workflows (import-n8n.ts): run from apps/runner with `pnpm exec tsx --test <this file's absolute path>`. The code steps it writes are run
// here too, as the engine would: a module whose `code` gets the step's inputs with their {{ }} already worked out.
import assert from "node:assert/strict";
import { test } from "node:test";

import { importN8n, type N8nImport } from "./import-n8n";
import { allSteps, type FlowStep } from "./model";

type Node = { name: string; type: string; typeVersion?: number; parameters?: Record<string, unknown>; position?: [number, number]; disabled?: boolean; notes?: string; onError?: string };
const node = (name: string, type: string, parameters: Record<string, unknown> = {}, extra: Partial<Node> = {}): Node => ({ name, type: type.includes(".") ? type : `n8n-nodes-base.${type}`, typeVersion: 1, parameters, position: [0, 0], ...extra });
const link = (...targets: string[]) => targets.map((node) => ({ node, type: "main", index: 0 }));
const workflow = (nodes: Node[], connections: Record<string, Record<string, unknown>>, extra: Record<string, unknown> = {}) => JSON.stringify({ name: "Orders", nodes, connections, ...extra });
const imported = (text: string, options: { pieces?: Record<string, { version: string }> } = {}): N8nImport => {
  const result = importN8n(text, options);
  if ("error" in result) throw new Error(result.error);
  return result;
};
const steps = (result: N8nImport) => allSteps(result.flow.trigger);
const stepNamed = (result: N8nImport, display: string): FlowStep => {
  const found = steps(result).find((step) => step.displayName === display);
  assert.ok(found, `no step ${display} in ${steps(result).map((step) => step.displayName).join(", ")}`);
  return found;
};
const input = (step: FlowStep) => step.settings.input as Record<string, unknown>;
/** A code step's code run as the engine runs it, with its inputs as given (their {{ }} worked out by the caller). */
async function run(step: FlowStep, inputs: Record<string, unknown>): Promise<unknown> {
  const source = (step.settings.sourceCode as { code: string }).code;
  const loaded = (await import(`data:text/javascript,${encodeURIComponent(source)}`)) as { code: (inputs: Record<string, unknown>) => Promise<unknown> };
  return loaded.code(inputs);
}
const webhook = node("Webhook", "webhook", { httpMethod: "POST", path: "orders" }, { typeVersion: 2 });

test("a webhook, plain Edit Fields and an HTTP request: paths where n8n read values", () => {
  const result = imported(
    workflow(
      [
        webhook,
        node("Tidy", "set", { mode: "manual", includeOtherFields: true, assignments: { assignments: [{ name: "who", value: "={{ $json.body.name }}", type: "string" }, { name: "count", value: "3", type: "number" }] } }, { typeVersion: 3.4 }),
        node("Tell", "httpRequest", { method: "POST", url: "=https://example.com/{{ $('Webhook').item.json.query.id }}", sendBody: true, specifyBody: "json", jsonBody: '={ "email": "{{ $json.body.email }}", "n": {{ $json.count }} }' }, { typeVersion: 4.2 }),
      ],
      { Webhook: { main: [link("Tidy")] }, Tidy: { main: [link("Tell")] } },
    ),
  );
  assert.equal(result.flow.displayName, "Orders");
  assert.equal(result.flow.trigger.settings.triggerName, "catch_webhook");
  const tidy = stepNamed(result, "Tidy");
  assert.equal(tidy.builtin, "edit_fields");
  assert.deepEqual(input(tidy), { items: "{{trigger.output}}", mode: "set", fields: { who: "$item.body.name", count: 3 } });
  const tell = stepNamed(result, "Tell");
  assert.equal(tell.type, "PIECE");
  assert.equal(input(tell).url, "https://example.com/{{trigger.output.queryParams.id}}");
  assert.equal(input(tell).body_type, "json");
  assert.deepEqual(input(tell).body, { data: { email: "{{tidy.output[0].body.email}}", n: "{{tidy.output[0].count}}" } });
  assert.equal(result.converted, 3);
  assert.ok(result.notes.some((note) => note.node === "Tell" && /for each item/.test(note.text)), "a request after a list says it's sent once");
  assert.ok(result.notes.some((note) => note.node === "Webhook" && /\/orders \(POST\)/.test(note.text)));
});

test("Edit Fields that work something out become a code step that runs n8n's expressions", async () => {
  const result = imported(
    workflow([webhook, node("Shape", "set", { mode: "manual", assignments: { assignments: [{ name: "greeting", value: "=Hello {{ $json.name.toUpperCase() }}!", type: "string" }, { name: "total", value: "={{ $json.price * $json.qty }}", type: "number" }, { name: "meta.source", value: "n8n", type: "string" }] } }, { typeVersion: 3.4 })], { Webhook: { main: [link("Shape")] } }),
  );
  const shape = stepNamed(result, "Shape");
  assert.equal(shape.type, "CODE");
  assert.equal(shape.builtin, undefined);
  assert.equal(input(shape).items, "{{trigger.output}}");
  const out = await run(shape, { items: [{ name: "asha", price: 2.5, qty: 4, other: true }, { name: "ravi", price: 1, qty: 1 }] });
  assert.deepEqual(out, [
    { greeting: "Hello ASHA!", total: 10, meta: { source: "n8n" } },
    { greeting: "Hello RAVI!", total: 1, meta: { source: "n8n" } },
  ]);
});

test("IF with plain conditions is a router; a Merge after its branches comes after the router", () => {
  const result = imported(
    workflow(
      [
        webhook,
        node("Paid?", "if", { conditions: { options: { caseSensitive: true }, combinator: "and", conditions: [{ leftValue: "={{ $json.body.status }}", rightValue: "paid", operator: { type: "string", operation: "equals" } }, { leftValue: "={{ $json.body.total }}", rightValue: 10, operator: { type: "number", operation: "gt" } }] } }, { typeVersion: 2 }),
        node("Thank", "set", { mode: "manual", includeOtherFields: true, assignments: { assignments: [{ name: "thanked", value: "true", type: "boolean" }] } }, { typeVersion: 3.4 }),
        node("Chase", "set", { mode: "manual", includeOtherFields: true, assignments: { assignments: [{ name: "chased", value: "true", type: "boolean" }] } }, { typeVersion: 3.4 }),
        node("Together", "merge", { mode: "append" }, { typeVersion: 3 }),
      ],
      { Webhook: { main: [link("Paid?")] }, "Paid?": { main: [link("Thank"), link("Chase")] }, Thank: { main: [[{ node: "Together", type: "main", index: 0 }]] }, Chase: { main: [[{ node: "Together", type: "main", index: 1 }]] } },
    ),
  );
  const router = stepNamed(result, "Paid?");
  assert.equal(router.type, "ROUTER");
  const branches = router.settings.branches as Array<{ branchName: string; branchType: string; conditions?: unknown }>;
  assert.deepEqual(branches.map((branch) => [branch.branchName, branch.branchType]), [["True", "CONDITION"], ["False", "FALLBACK"]]);
  assert.deepEqual(branches[0]!.conditions, [[{ operator: "TEXT_EXACTLY_MATCHES", firstValue: "{{trigger.output.body.status}}", secondValue: "paid", caseSensitive: true }, { operator: "NUMBER_IS_GREATER_THAN", firstValue: "{{trigger.output.body.total}}", secondValue: "10", caseSensitive: true }]]);
  assert.deepEqual(router.children?.map((child) => child?.displayName), ["Thank", "Chase"]);
  const together = router.nextAction;
  assert.equal(together?.displayName, "Together");
  assert.deepEqual(input(together!), { first: "{{thank.output}}", second: "{{chase.output}}", mode: "append", first_key: "", second_key: "", keep: "both" });
});

test("IF with an expression is worked out by a code step first, which the router reads", async () => {
  const result = imported(
    workflow([webhook, node("Big?", "if", { conditions: { combinator: "or", conditions: [{ leftValue: "={{ $json.body.items.length }}", rightValue: 2, operator: { type: "number", operation: "gte" } }] } }, { typeVersion: 2 })], { Webhook: { main: [link("Big?")] } }),
  );
  const [, test, router] = steps(result);
  assert.equal(test?.displayName, "Big?: the test");
  assert.equal(router?.type, "ROUTER");
  assert.deepEqual((router!.settings.branches as Array<{ conditions?: unknown }>)[0]!.conditions, [[{ operator: "BOOLEAN_IS_TRUE", firstValue: `{{${test!.name}.output.matches[0]}}`, secondValue: "", caseSensitive: false }]]);
  assert.deepEqual(await run(test!, { items: { body: { items: [1, 2, 3] } } }), { matches: [true] });
  assert.deepEqual(await run(test!, { items: { body: { items: [1] } } }), { matches: [false] });
});

test("Switch's rules are branches, with its extra output as the fallback", () => {
  const rule = (value: string) => ({ conditions: { combinator: "and", conditions: [{ leftValue: "={{ $json.body.kind }}", rightValue: value, operator: { type: "string", operation: "equals" } }] }, renameOutput: true, outputKey: value });
  const result = imported(
    workflow(
      [webhook, node("Kind", "switch", { rules: { values: [rule("bug"), rule("idea")] }, options: { fallbackOutput: "extra" } }, { typeVersion: 3 }), node("Bug", "noOp"), node("Idea", "stopAndError", { errorMessage: "=No ideas: {{ $json.body.kind }}" }), node("Else", "limit", { maxItems: 2 })],
      { Webhook: { main: [link("Kind")] }, Kind: { main: [link("Bug"), link("Idea"), link("Else")] } },
    ),
  );
  const router = stepNamed(result, "Kind");
  assert.deepEqual((router.settings.branches as Array<{ branchName: string }>).map((branch) => branch.branchName), ["bug", "idea", "Otherwise"]);
  assert.deepEqual(router.children?.map((child) => child?.displayName ?? null), [null, "Idea", "Else"]);
  assert.equal(input(router.children![1]!).message, "No ideas: {{trigger.output.body.kind}}");
});

test("Loop Over Items is a loop: the body inside it, and what's done after", () => {
  const result = imported(
    workflow(
      [
        webhook,
        node("Split", "splitOut", { fieldToSplitOut: "body.orders" }),
        node("Each", "splitInBatches", { batchSize: 1 }, { typeVersion: 3 }),
        node("Call", "httpRequest", { method: "GET", url: "=https://example.com/orders/{{ $json.id }}" }, { typeVersion: 4.2 }),
        node("Done", "noOp"),
      ],
      { Webhook: { main: [link("Split")] }, Split: { main: [link("Each")] }, Each: { main: [link("Done"), link("Call")] }, Call: { main: [link("Each")] } },
    ),
  );
  const loop = stepNamed(result, "Each");
  assert.equal(loop.type, "LOOP_ON_ITEMS");
  assert.equal(loop.settings.items, "{{split.output}}");
  assert.equal(loop.firstLoopAction?.displayName, "Call");
  assert.equal(input(loop.firstLoopAction!).url, "https://example.com/orders/{{each.output.item.id}}");
  assert.equal(loop.firstLoopAction?.nextAction ?? null, null, "the way back to the loop isn't a step");
  assert.ok(!result.notes.some((note) => note.node === "Call" && /for each item/.test(note.text)), "inside the loop it's one item at a time");
});

test("the Code node runs as n8n's would, for all items or each", async () => {
  const all = imported(workflow([webhook, node("Double", "code", { jsCode: "return $input.all().map((item) => ({ json: { n: item.json.n * 2, first: $('Webhook').first().json.body.tag } }));" }, { typeVersion: 2 })], { Webhook: { main: [link("Double")] } }));
  const double = stepNamed(all, "Double");
  assert.deepEqual(input(double), { items: "{{trigger.output}}", nodes: { Webhook: "{{trigger.output}}" } });
  assert.deepEqual(await run(double, { items: [{ n: 1 }, { n: 4 }], nodes: { Webhook: { body: { tag: "x" } } } }), [{ n: 2, first: "x" }, { n: 8, first: "x" }]);

  const each = imported(workflow([webhook, node("Mark", "code", { mode: "runOnceForEachItem", jsCode: "$json.seen = $itemIndex;\nreturn { json: $json };" }, { typeVersion: 2 })], { Webhook: { main: [link("Mark")] } }));
  assert.deepEqual(await run(stepNamed(each, "Mark"), { items: [{ a: 1 }, { a: 2 }] }), [{ a: 1, seen: 0 }, { a: 2, seen: 1 }]);

  const old = imported(workflow([webhook, node("Old", "function", { functionCode: "return items.filter((item) => item.json.keep);" })], { Webhook: { main: [link("Old")] } }));
  assert.deepEqual(await run(stepNamed(old, "Old"), { items: [{ keep: true, v: 1 }, { keep: false }] }), [{ keep: true, v: 1 }]);

  const python = imported(workflow([webhook, node("Py", "code", { language: "python", pythonCode: "return items" }, { typeVersion: 2 })], { Webhook: { main: [link("Py")] } }));
  assert.equal(stepNamed(python, "Py").skip, true);
  assert.ok(python.notes.some((note) => note.node === "Py" && note.kind === "left out"));
});

test("Filter: a plain test is the built-in step, anything more a code step", async () => {
  const plain = imported(workflow([webhook, node("Open", "filter", { conditions: { conditions: [{ leftValue: "={{ $json.state }}", rightValue: "open", operator: { type: "string", operation: "equals" } }] } }, { typeVersion: 2 })], { Webhook: { main: [link("Open")] } }));
  assert.deepEqual(input(stepNamed(plain, "Open")), { items: "{{trigger.output}}", field: "state", test: "equals", value: "open", keep: "passing" });
  const worked = imported(workflow([webhook, node("Long", "filter", { conditions: { options: { caseSensitive: false }, conditions: [{ leftValue: "={{ $json.title.trim() }}", rightValue: "BUG", operator: { type: "string", operation: "startsWith" } }] } }, { typeVersion: 2 })], { Webhook: { main: [link("Long")] } }));
  assert.deepEqual(await run(stepNamed(worked, "Long"), { items: [{ title: " bug: x" }, { title: "feature" }] }), [{ title: " bug: x" }]);
});

test("schedules: each of n8n's kinds as the schedule trigger, or a cron expression", () => {
  const trigger = (interval: Record<string, unknown>) => imported(workflow([node("Every", "scheduleTrigger", { rule: { interval: [interval] } }, { typeVersion: 1.2 })], {}, { settings: { timezone: "Asia/Kolkata" } })).flow.trigger.settings;
  assert.deepEqual([trigger({ field: "minutes", minutesInterval: 15 }).triggerName, (trigger({ field: "minutes", minutesInterval: 15 }).input as Record<string, unknown>).minutes], ["every_x_minutes", 15]);
  assert.deepEqual(trigger({ field: "days", triggerAtHour: 9 }).input, { hour_of_the_day: 9, run_on_weekends: true, timezone: "Asia/Kolkata" });
  assert.deepEqual(trigger({ field: "weeks", triggerAtDay: [1, 3], triggerAtHour: 8, triggerAtMinute: 30 }), { pieceName: "@activepieces/piece-schedule", pieceVersion: "", triggerName: "cron_expression", input: { cronExpression: "30 8 * * 1,3", timezone: "Asia/Kolkata" }, propertySettings: {} });
  assert.equal((trigger({ field: "cronExpression", expression: "0 0 6 * * 1-5" }).input as Record<string, unknown>).cronExpression, "0 6 * * 1-5");
  assert.equal(imported(workflow([node("Every", "scheduleTrigger", { rule: { interval: [{}] } }, { typeVersion: 1.2 })], {})).flow.settings?.timezone, undefined);
});

test("what isn't here: a turned-off step keeping n8n's settings, said in the list and on the step", () => {
  const result = imported(
    workflow([webhook, node("Post", "slack", { resource: "message", channel: "#ops" }), node("Off", "limit", { maxItems: 1 }, { disabled: true }), node("After", "sort", { sortFieldsUi: { sortField: [{ fieldName: "at", order: "descending" }] } })], { Webhook: { main: [link("Post")] }, Post: { main: [link("Off")] }, Off: { main: [link("After")] } }),
    { pieces: { "@activepieces/piece-slack": { version: "0.9.1" }, "@activepieces/piece-webhook": { version: "0.1.20" } } },
  );
  assert.equal(result.flow.trigger.settings.pieceVersion, "0.1.20", "pieces at the room's versions");
  const post = stepNamed(result, "Post");
  assert.equal(post.skip, true);
  assert.match((post.settings.sourceCode as { code: string }).code, /"channel": "#ops"/);
  assert.match(result.flow.stepNotes?.[post.name] ?? "", /no step here|piece/);
  assert.equal(stepNamed(result, "Off").skip, true);
  assert.equal(input(stepNamed(result, "After")).items, "{{trigger.output}}", "a turned-off step hands on what it was given, as in n8n");
  assert.equal(result.converted, 3);
  assert.equal(result.nodes, 4);
});

test("the Text Classifier's outputs are a router on its categories", () => {
  const result = imported(
    workflow(
      [webhook, node("Sort it", "@n8n/n8n-nodes-langchain.textClassifier", { inputText: "={{ $json.body.text }}", categories: { categories: [{ category: "bug", description: "broken" }, { category: "idea" }] }, options: { fallback: "other" } }), node("Model", "@n8n/n8n-nodes-langchain.lmChatOpenAi"), node("File it", "limit", { maxItems: 1 }), node("Other", "limit", { maxItems: 2 })],
      { Webhook: { main: [link("Sort it")] }, "Sort it": { main: [link("File it"), [], link("Other")] }, Model: { ai_languageModel: [[{ node: "Sort it", type: "ai_languageModel", index: 0 }]] } },
    ),
  );
  const classify = stepNamed(result, "Sort it");
  assert.deepEqual(input(classify), { text: "{{trigger.output.body.text}}", categories: "bug: broken\nidea", multiple: false, fallback: "Other", model: "" });
  const router = classify.nextAction!;
  assert.equal(router.type, "ROUTER");
  assert.deepEqual(router.children?.map((child) => child?.displayName ?? null), ["File it", null, "Other"]);
  assert.ok(result.notes.some((note) => note.node === "Sort it" && /Model/.test(note.text)), "its model isn't brought over, and that's said");
  assert.ok(!result.notes.some((note) => note.node === "Model"), "the model isn't a node left out");
});

test("an AI Agent comes with its memory, sums, workflows and the shape of its answer; the rest of its tools are said", () => {
  const ai = (kind: string) => ({ [kind]: [[{ node: "Helper", type: kind, index: 0 }]] });
  const result = imported(
    workflow(
      [
        webhook,
        node("Helper", "@n8n/n8n-nodes-langchain.agent", { promptType: "define", text: "=Answer {{ $json.body.message }}", hasOutputParser: true, options: { systemMessage: "You help customers.", maxIterations: 6 } }),
        node("Model", "@n8n/n8n-nodes-langchain.lmChatOpenAi"),
        node("Memory", "@n8n/n8n-nodes-langchain.memoryBufferWindow", { sessionIdType: "customKey", sessionKey: "={{ $json.body.email }}", contextWindowLength: 8 }),
        node("Calculator", "@n8n/n8n-nodes-langchain.toolCalculator"),
        node("Order", "@n8n/n8n-nodes-langchain.toolWorkflow", { name: "order_status", description: "Looks up an order", workflowId: { value: "7", cachedResultName: "Order status" }, workflowInputs: { value: { order: "={{ $fromAI('order', 'its number', 'number') }}" }, schema: [{ id: "order", type: "number", required: true }, { id: "note", type: "string" }, { id: "gone", type: "string", removed: true }] } }),
        node("Slack", "n8n-nodes-base.slackTool"),
        node("Parser", "@n8n/n8n-nodes-langchain.outputParserStructured", { jsonSchemaExample: '{"reply": "Hello", "urgent": true, "topics": ["a"]}' }),
        node("After", "set", { mode: "manual", includeOtherFields: true, assignments: { assignments: [{ name: "reply", value: "={{ $json.output.reply }}", type: "string" }] } }, { typeVersion: 3.4 }),
      ],
      { Webhook: { main: [link("Helper")] }, Helper: { main: [link("After")] }, Model: ai("ai_languageModel"), Memory: ai("ai_memory"), Calculator: ai("ai_tool"), Order: ai("ai_tool"), Slack: ai("ai_tool"), Parser: ai("ai_outputParser") },
    ),
  );
  const agent = stepNamed(result, "Helper");
  assert.equal(agent.builtin, "ai_agent");
  assert.deepEqual(input(agent), {
    prompt: "Answer {{trigger.output.body.message}}",
    instructions: "You help customers.",
    tools: [{ kind: "calculate" }, { kind: "flow", flow: "", name: "order_status", description: "Looks up an order", inputs: "order (number, required): its number\nnote (string)" }],
    shape: "reply (string, required): such as Hello\nurgent (boolean, required): such as true\ntopics (list, required)",
    memory: "{{trigger.output.body.email}}",
    memory_messages: 16,
    stop_when_steered: false,
    rounds: 6,
    model: "",
  });
  assert.equal(result.converted, 7, "those that came over into the agent count; the model and Slack don't");
  const said = result.notes.filter((note) => note.node === "Helper").map((note) => note.text);
  assert.ok(said.some((text) => text.includes("(Model, Slack)")), said.join(" | "));
  assert.ok(said.some((text) => text.includes('"Order status"') && text.includes("choose it")), said.join(" | "));
  const after = input(stepNamed(result, "After"));
  assert.equal(after.items, `{{${agent.name}.output}}`);
  assert.deepEqual(after.fields, { reply: "$item.output.reply" }, "what comes after reads the shaped answer");
});

test("a workflow others call, and one for errors, start on those events here", () => {
  const start = (type: string) =>
    imported(workflow([node("Start", type), node("Tidy", "set", { mode: "manual", includeOtherFields: true, assignments: { assignments: [{ name: "id", value: "={{ $json.query.id }}", type: "string" }] } }, { typeVersion: 3.4 })], { Start: { main: [link("Tidy")] } }));
  const called = start("executeWorkflowTrigger");
  assert.deepEqual(called.flow.trigger.settings.room, { event: "flow.called" });
  assert.deepEqual(input(stepNamed(called, "Tidy")), { items: "{{trigger.output}}", mode: "set", fields: { id: "$item.query.id" } });
  assert.deepEqual(start("errorTrigger").flow.trigger.settings.room, { event: "flow.failed" });
  assert.equal(imported(workflow([webhook], {})).flow.trigger.settings.room, undefined);
});

test("an AI Agent on its own is asked what the chat was, and a schema's names that can't be used leave its shape out", () => {
  const result = imported(
    workflow([webhook, node("Helper", "@n8n/n8n-nodes-langchain.agent"), node("Parser", "@n8n/n8n-nodes-langchain.outputParserStructured", { schemaType: "manual", inputSchema: '{"properties": {"first name": {"type": "string"}}}' })], {
      Webhook: { main: [link("Helper")] },
      Parser: { ai_outputParser: [[{ node: "Helper", type: "ai_outputParser", index: 0 }]] },
    }),
  );
  assert.equal(input(stepNamed(result, "Helper")).prompt, "{{trigger.output.chatInput}}");
  assert.equal(input(stepNamed(result, "Helper")).shape, "");
  assert.ok(result.notes.some((note) => note.text.includes("(Parser) isn't brought over")));
});

test("two things after the trigger, and a Merge of them, come one after another and then merged", () => {
  const result = imported(
    workflow(
      [webhook, node("A", "limit", { maxItems: 1 }), node("B", "limit", { maxItems: 2 }), node("Both", "merge", { mode: "combine", combineBy: "combineByFields", fieldsToMatchString: "id", joinMode: "keepEverything" }, { typeVersion: 3 })],
      { Webhook: { main: [link("A", "B")] }, A: { main: [[{ node: "Both", type: "main", index: 0 }]] }, B: { main: [[{ node: "Both", type: "main", index: 1 }]] } },
    ),
  );
  assert.deepEqual(steps(result).map((step) => step.displayName), ["Webhook", "A", "B", "Both"]);
  assert.deepEqual(input(stepNamed(result, "Both")), { first: "{{a.output}}", second: "{{b.output}}", mode: "match", first_key: "id", second_key: "id", keep: "all" });
});

test("its name, tags, settings, sticky notes, notes and pinned data come too", () => {
  const result = imported(
    workflow([webhook, node("Count", "summarize", { fieldsToSummarize: { values: [{ aggregation: "sum", field: "n" }] }, fieldsToSplitBy: "team" }, { notes: "Totals by team" }), node("Read me", "stickyNote", { content: "## Orders\nWhat this does", width: 300, height: 200 }, { position: [-200, -100] })], { Webhook: { main: [link("Count")] } }, {
      tags: [{ name: "Billing" }, "ops"],
      settings: { executionTimeout: 120, saveDataSuccessExecution: "none" },
      pinData: { Count: [{ json: { team: "a", sum_n: 3 } }] },
    }),
  );
  assert.deepEqual(result.flow.tags, ["billing", "ops"]);
  assert.deepEqual(result.flow.settings, { timeoutSeconds: 120, saveSucceeded: false });
  assert.deepEqual(result.flow.stickies, [{ id: "note_n8n1", text: "## Orders\nWhat this does", x: 0, y: 0, width: 300, height: 200 }]);
  const count = stepNamed(result, "Count");
  assert.deepEqual(input(count), { items: "{{trigger.output}}", operation: "sum", field: "n", group_by: "team", separator: ", " });
  assert.match(result.flow.stepNotes?.[count.name] ?? "", /Totals by team/);
  assert.deepEqual(result.flow.pinned, { [count.name]: [{ team: "a", sum_n: 3 }] });
});

test("a Merge with one input connected hands it on; the webhook's pinned data is the trigger's", () => {
  const result = imported(
    workflow([webhook, node("Only", "merge", { mode: "append" }, { typeVersion: 3 }), node("Then", "limit", { maxItems: 1 })], { Webhook: { main: [link("Only")] }, Only: { main: [link("Then")] } }, { pinData: { Webhook: [{ json: { body: { id: 7 }, query: { a: "1" } } }] } }),
  );
  assert.deepEqual(steps(result).map((step) => step.displayName), ["Webhook", "Then"]);
  assert.equal(input(stepNamed(result, "Then")).items, "{{trigger.output}}");
  assert.deepEqual(result.flow.pinned, { trigger: { body: { id: 7 }, query: { a: "1" }, queryParams: { a: "1" } } });
});

test("nodes copied from n8n's editor, with no trigger, start when called", () => {
  const result = imported(JSON.stringify({ nodes: [node("Just this", "limit", { maxItems: 3 })], connections: {} }));
  assert.equal(result.flow.trigger.settings.triggerName, "catch_webhook");
  assert.deepEqual(steps(result).map((step) => step.displayName), ["When called", "Just this"]);
});

test("what isn't a workflow is said plainly", () => {
  assert.match((importN8n("{ nope") as { error: string }).error, /isn't JSON/);
  assert.match((importN8n('{"name": "x", "nodes": []}') as { error: string }).error, /no nodes/);
  assert.match((importN8n("[1, 2]") as { error: string }).error, /no nodes/);
});
