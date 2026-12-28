import { describe, expect, it } from "vitest";

import { EvalInput, promptfooConfig } from "./evals.js";

const column = { id: "c1", model: "gemma4:e4b", temperature: null, maxTokens: null, json: false };
const test = { id: "t1", name: "France", values: { place: "France" }, checks: [{ type: "contains", value: "Paris" }] };
const good = { system: "Be brief.", messages: [{ role: "user", content: "Capital of {{place}}?" }], columns: [column], cases: [test] };
const parse = (over: object = {}) => EvalInput.parse({ ...good, ...over });

describe("what may be sent", () => {
  it("takes a prompt, columns and cases", () => {
    expect(parse().oneAtATime).toBe(false);
    expect(parse().grader).toBeNull();
  });

  it("needs a case and a column, and something from the user last", () => {
    expect(EvalInput.safeParse({ ...good, cases: [] }).success).toBe(false);
    expect(EvalInput.safeParse({ ...good, columns: [] }).success).toBe(false);
    expect(EvalInput.safeParse({ ...good, messages: [{ role: "assistant", content: "Hi" }] }).success).toBe(false);
  });

  it("stops at the limits", () => {
    expect(EvalInput.safeParse({ ...good, cases: Array(31).fill(test) }).success).toBe(false);
    expect(EvalInput.safeParse({ ...good, columns: Array(5).fill(column) }).success).toBe(false);
    expect(EvalInput.safeParse({ ...good, cases: [{ ...test, checks: Array(11).fill(test.checks[0]) }] }).success).toBe(false);
  });

  it("wants a check to say what it looks for, unless it doesn't need to", () => {
    const withCheck = (check: object) => EvalInput.safeParse({ ...good, cases: [{ ...test, checks: [check] }] }).success;
    expect(withCheck({ type: "contains", value: "  " })).toBe(false);
    expect(withCheck({ type: "is-json" })).toBe(true);
    expect(withCheck({ type: "contains-json", value: "" })).toBe(true);
    expect(withCheck({ type: "latency", value: "soon" })).toBe(false);
    expect(withCheck({ type: "latency", value: "5000" })).toBe(true);
    expect(withCheck({ type: "webhook", value: "http://example.com" })).toBe(false);
  });

  it("refuses a column id or variable that isn't a plain name", () => {
    expect(EvalInput.safeParse({ ...good, columns: [{ ...column, id: "../x" }] }).success).toBe(false);
    expect(EvalInput.safeParse({ ...good, cases: [{ ...test, values: { "bad name": "x" } }] }).success).toBe(false);
  });
});

describe("the config promptfoo gets", () => {
  it("has the conversation as one prompt, the system's first", () => {
    const [prompt] = promptfooConfig(parse()).prompts;
    expect(JSON.parse(prompt!.raw)).toEqual([{ role: "system", content: "Be brief." }, { role: "user", content: "Capital of {{place}}?" }]);
    expect(JSON.parse(promptfooConfig(parse({ system: "" })).prompts[0]!.raw)).toEqual([{ role: "user", content: "Capital of {{place}}?" }]);
    // One on a single line can be taken for a file's name.
    expect(prompt!.raw).toContain("\n");
  });

  it("keeps text that only looks like a template, and still fills in the variables", () => {
    const raw = (content: string, values: Record<string, string>) => {
      const made = promptfooConfig(parse({ messages: [{ role: "user", content }], cases: [{ ...test, values }] }));
      return [(JSON.parse(made.prompts[0]!.raw) as Array<{ content: string }>)[1]!.content, made.tests[0]!.vars] as const;
    };
    expect(raw("{% if %} {# x #} {{place}}, {{unset}}", { place: "France" })).toEqual(["{{ '{' }}% if %} {{ '{' }}# x {{ '#' }}} {{place}}, {{ '{' }}{unset}}", { place: "France" }]);
    // The end of a note without its start stops Nunjucks.
    expect(raw("a #} b", { place: "France" })[0]).toBe("a {{ '#' }}} b");
    // A brace before a variable mustn't join up with it.
    expect(raw("{{{place}}}", { place: "France" })[0]).toBe("{{ '{' }}{{place}}}");
  });

  it("hands over a value or a name it would read as something else as one object", () => {
    const made = (values: Record<string, string>) => promptfooConfig(parse({ messages: [{ role: "user", content: `{{${Object.keys(values)[0]}}}` }], cases: [{ ...test, values }] }));
    for (const values of [{ a: "{{b}}" }, { a: "file:///etc/passwd" }, { a: "package:x" }, { a: "line\n" }, { "my-var": "x" }, { "user.name": "x" }, { env: "x" }] as Record<string, string>[]) {
      const [name] = Object.keys(values);
      expect(JSON.parse(made(values).prompts[0]!.raw)[1].content).toBe(`{{ _values['${name}'] }}`);
      expect(made(values).tests[0]!.vars).toMatchObject({ _values: values });
    }
    expect(made({ a: "file:///etc/passwd" }).tests[0]!.vars).not.toHaveProperty("a");
  });

  it("leaves a variable as it's written in a case that has no value for it", () => {
    const made = promptfooConfig(parse({ cases: [test, { ...test, id: "t2", values: {} }] }));
    expect(made.tests.map((one) => one.vars)).toMatchObject([{ _values: { place: "France" } }, { _values: { place: "{{place}}" } }]);
  });

  it("has a provider for each column, with only the settings it chose", () => {
    const { providers } = promptfooConfig(parse({ columns: [column, { ...column, id: "c2", model: "other", temperature: 0, maxTokens: 50, json: true }] }));
    expect(providers[0]).toEqual({ id: "openai:chat:gemma4:e4b", label: "c1", config: {} });
    expect(providers[1]).toEqual({ id: "openai:chat:other", label: "c2", config: { temperature: 0, max_tokens: 50, response_format: { type: "json_object" } } });
  });

  it("turns checks into assertions", () => {
    const checks = [{ type: "contains", value: "a" }, { type: "is-json" }, { type: "latency", value: "5000" }, { type: "javascript", value: "output.length < 5" }];
    expect(promptfooConfig(parse({ cases: [{ ...test, checks }] })).tests[0]!.assert).toEqual([{ type: "contains", value: "a" }, { type: "is-json" }, { type: "latency", threshold: 5000 }, { type: "javascript", value: "output.length < 5" }]);
  });

  it("fills variables into a check, and takes the rest of it as text", () => {
    const check = (value: string) => promptfooConfig(parse({ cases: [{ ...test, checks: [{ type: "contains", value }] }] })).tests[0]!.assert[0];
    expect(check("in {{place}}")).toEqual({ type: "contains", value: "in {{place}}" });
    expect(check("{{ user }}")).toEqual({ type: "contains", value: "{{ '{' }}{ user }}" });
    expect(check("file:///etc/passwd")).toEqual({ type: "contains", value: "{{ '' }}file:///etc/passwd" });
  });

  it("names who judges only when there's someone to", () => {
    expect(promptfooConfig(parse())).not.toHaveProperty("defaultTest");
    expect(promptfooConfig(parse({ grader: "gemma4:e4b" })).defaultTest).toEqual({ options: { provider: "openai:chat:gemma4:e4b" } });
  });

  it("runs one at a time when the models share a machine", () => {
    expect(promptfooConfig(parse({ oneAtATime: true })).evaluateOptions.maxConcurrency).toBe(1);
    expect(promptfooConfig(parse()).evaluateOptions.maxConcurrency).toBe(4);
  });
});
