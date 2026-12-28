// What Evals send is what the Playground sends, whatever is in it. promptfoo reads its config as templates, so text such as {{my-var}},
// {% if %}, {# a note #} or file:///… has to reach the model, and the checks, as it was written. The real promptfoo in E2ETST's
// sandbox, through the gateway, to a stand-in model on Ollama's port (AI_PROVIDER=ollama, and Ollama itself not running), which
// repeats what it's asked.
//   node --env-file=../../.env test/evals-text.e2e.mjs        (from apps/runner, with the dev stack running)
import { createServer } from "node:http";

import { signServiceToken } from "@codechatter/auth/service-token";
import { renderPrompt } from "@codechatter/contracts";

const ROOM = process.env.E2E_ROOM ?? "E2ETST";
const RUNNER = process.env.RUNNER_URL ?? "http://127.0.0.1:4200";
const { SERVICE_SECRET: SECRET, AI_MODEL: MODEL } = process.env;
if (!SECRET || !MODEL) throw new Error("SERVICE_SECRET or AI_MODEL missing (run with --env-file=../../.env)");

const results = [];
const check = (name, ok, detail = "") => {
  results.push(Boolean(ok));
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail && !ok ? `  — ${String(detail).replace(/\s+/g, " ").slice(0, 700)}` : ""}`);
};

/** Every conversation it was asked about. The judge's gets a yes; the rest get their last message back. */
const asked = [];
const model = createServer((req, res) => {
  let body = "";
  req.on("data", (chunk) => (body += chunk));
  req.on("end", () => {
    const { messages = [] } = body ? JSON.parse(body) : {};
    if (messages.length > 0) asked.push(messages);
    const judged = JSON.stringify(messages).includes("RUBRIC");
    const content = judged ? JSON.stringify({ reason: "Yes.", pass: true, score: 1 }) : (messages.at(-1)?.content ?? "");
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ id: "1", object: "chat.completion", model: MODEL, choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }], usage: { prompt_tokens: 5, completion_tokens: 5, total_tokens: 10 } }));
  });
});
await new Promise((resolve, reject) => {
  model.once("error", () => reject(new Error("Something is on port 11434 (Ollama?). This test puts its own model there: stop it first.")));
  model.listen(11434, resolve);
});

async function evals({ system, content, cases, grader = null }) {
  asked.length = 0;
  const response = await fetch(`${RUNNER}/rooms/${ROOM}/evals`, {
    method: "POST",
    headers: { authorization: `Bearer ${signServiceToken(SECRET, { aud: "runner", sub: ROOM, uid: "e2e-user", name: "E2E" })}`, "content-type": "application/json" },
    body: JSON.stringify({ system, messages: [{ role: "user", content }], columns: [{ id: "c1", model: MODEL, temperature: null, maxTokens: null, json: false }], oneAtATime: true, grader, cases }),
  });
  const events = (await response.text()).split("\n").filter(Boolean).map((line) => JSON.parse(line));
  const report = events.find((event) => event.type === "done")?.report;
  if (!report) throw new Error(JSON.stringify(events).slice(0, 600));
  return report;
}

/** Whether each case asked just what the Playground would have. */
function sentAsWritten({ system, content, cases }) {
  const was = new Set(asked.map((messages) => JSON.stringify(messages.map((message) => [message.role, message.content]))));
  return cases.filter(({ values }) => !was.has(JSON.stringify([["system", renderPrompt(system, values)], ["user", renderPrompt(content, values)]])));
}
const missed = (input) => sentAsWritten(input).map((test) => test.values).concat(asked.slice(0, 2)).map((one) => JSON.stringify(one)).join(" | ");

/** Pieces that mean something to a template, put together the same way every time. */
function mixedUp(count) {
  const pieces = ["{{", "}}", "{%", "%}", "{#", "#}", "{", "}", "{{text}}", "{{ other }}", "{{ env.HOME }}", "{% raw %}", "{% endraw %}", "'", '"', "\\", "\n", " ", "é", "a-b", "|", "$&", "file://x", "text"];
  let seed = 7;
  const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648);
  return Array.from({ length: count }, () => Array.from({ length: 3 + (next() % 9) }, () => pieces[(next() >> 8) % pieces.length]).join(""));
}

try {
  const awkward = ["{{ foo }} and {% if x %}y{% endif %} {# a note #}", "{{other}}", "{{ env.HOME }}", "file:///etc/hostname", "package:left-pad", "ends in a new line\n", "{% if %} {{ ", 'It\'s "quoted"\\, over\ntwo lines\t{a: {b: 1}}', "[1, 2]", '{"a": 1}'];
  const values = {
    system: "Jinja: {% for x in y %}{{ unset }}{% endfor %} {# keep me #} {{my-var}} {{user.name}}, {",
    content: "Say {{text}}{{{other}}}",
    cases: [...awkward, ...mixedUp(19)].map((text, index) => ({ id: `t${index}`, name: `Text ${index}`, values: { text, other: "OTHER", "my-var": "DASH", "user.name": "DOT" }, checks: [] })),
  };
  await evals(values);
  check("awkward values reach the model as they are", sentAsWritten(values).length === 0 && asked.length === 29, missed(values));

  const written = { content: "Say {{text}}", cases: [{ id: "a", name: "A", values: { text: "hello" }, checks: [] }] };
  let wrong = "";
  for (const system of ["Read https://example.com/a*b.txt", 'Say "yes".', ...mixedUp(4)]) {
    const input = { ...written, system };
    await evals(input);
    if (sentAsWritten(input).length > 0) wrong += ` | ${missed(input)}`;
  }
  check("an awkward prompt does too", !wrong, wrong);

  const gap = { system: "S", content: "{{text}} for {{who}}", cases: [{ id: "a", name: "A", values: { text: "x", who: "Ann" }, checks: [] }, { id: "b", name: "B", values: { text: "y" }, checks: [] }] };
  await evals(gap);
  check("a variable with no value in one case stays as it's written there", sentAsWritten(gap).length === 0, missed(gap));

  // The model repeats the message, so a check on the text itself passes only if the check was taken as text too.
  const text = "{{ user }} {% if %} {# x #} file:///etc/hostname";
  const report = await evals({
    system: "S",
    content: "{{text}}",
    grader: MODEL,
    cases: [
      { id: "same", name: "Same", values: { text }, checks: [{ type: "equals", value: text }, { type: "contains", value: "{# x #}" }, { type: "contains", value: "{{text}}" }, { type: "javascript", value: "output === context.vars.text && !output.includes('{{ nothing')" }] },
      { id: "path", name: "Path", values: { text: "see file:///etc/hostname" }, checks: [{ type: "contains", value: "file:///etc/hostname" }] },
      { id: "wrong", name: "Wrong", values: { text: "plain" }, checks: [{ type: "contains", value: "{# x #}" }] },
      { id: "judged", name: "Judged", values: { text: "plain" }, checks: [{ type: "llm-rubric", value: "RUBRIC says {{ something }} about {{text}}" }] },
    ],
  });
  const cell = (id) => report.cells.find((one) => one.caseId === id);
  check("checks are taken as they're written, variables filled in", cell("same").pass && cell("path").pass, JSON.stringify([cell("same"), cell("path")]));
  check("and still fail when they should", !cell("wrong").pass && !cell("wrong").error, JSON.stringify(cell("wrong")));
  check("the judge is asked just what was written", cell("judged").pass && asked.some((messages) => JSON.stringify(messages).includes("RUBRIC says {{ something }} about plain")), JSON.stringify(asked.at(-1)));
} catch (error) {
  check("no unexpected error", false, error instanceof Error ? error.stack : String(error));
} finally {
  model.close();
  model.closeAllConnections();
}
const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} passed`);
process.exit(passed === results.length ? 0 : 1);
