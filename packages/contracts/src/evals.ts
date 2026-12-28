/**
 * Evals: a prompt's test cases, each with checks on the answer, run by promptfoo in the room's sandbox against the Playground's
 * columns, through the AI gateway. This is what's sent, the config promptfoo gets, and what comes back.
 */
import { z } from "zod";

import { PROMPT_LIMITS, PROMPT_VARIABLE } from "./prompts.js";

export const EVAL_CHECK_TYPES = ["contains", "icontains", "not-contains", "equals", "regex", "is-json", "contains-json", "javascript", "llm-rubric", "latency"] as const;
export type EvalCheckType = (typeof EVAL_CHECK_TYPES)[number];

/** These look at the answer's form, and need nothing to compare it with. */
export const checkNeedsValue = (type: EvalCheckType) => type !== "is-json" && type !== "contains-json";

export const EVAL_LIMITS = { cases: 30, checks: 10, columns: 4, valueChars: 20_000, checkChars: 4_000, nameChars: 120, idChars: 64, outputChars: 800, reasonChars: 400, bodyBytes: 8 * 1024 * 1024 } as const;

const EvalCheck = z
  .object({ type: z.enum(EVAL_CHECK_TYPES), value: z.string().max(EVAL_LIMITS.checkChars, "A check is too long.").default("") })
  .superRefine((check, context) => {
    if (checkNeedsValue(check.type) && !check.value.trim()) context.addIssue({ code: "custom", message: "A check is missing what to look for." });
    if (check.type === "latency" && !/^\d+$/.test(check.value.trim())) context.addIssue({ code: "custom", message: "A time limit has to be a whole number of milliseconds." });
  });

const Id = z.string().min(1).max(EVAL_LIMITS.idChars).regex(/^[\w-]+$/);

export const EvalInput = z.object({
  system: z.string().max(PROMPT_LIMITS.systemChars).default(""),
  messages: z
    .array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().max(PROMPT_LIMITS.messageChars) }))
    .min(1)
    .max(PROMPT_LIMITS.messages)
    .refine((list) => list.at(-1)?.role === "user" && list.at(-1)!.content.trim().length > 0, "The last message has to be the user's, with something in it."),
  columns: z
    .array(z.object({ id: Id, model: z.string().trim().min(1).max(PROMPT_LIMITS.modelChars), temperature: z.number().min(0).max(2).nullable(), maxTokens: z.number().int().min(1).max(PROMPT_LIMITS.maxTokens).nullable(), json: z.boolean() }))
    .min(1)
    .max(EVAL_LIMITS.columns),
  cases: z
    .array(
      z.object({
        id: Id,
        name: z.string().max(EVAL_LIMITS.nameChars),
        values: z.record(z.string().regex(/^[A-Za-z_][\w.-]*$/), z.string().max(EVAL_LIMITS.valueChars)),
        checks: z.array(EvalCheck).max(EVAL_LIMITS.checks),
      }),
    )
    .min(1, "Add a test case first.")
    .max(EVAL_LIMITS.cases),
  /** Models here share one machine: one call at a time. */
  oneAtATime: z.boolean().default(false),
  /** The model that judges `llm-rubric` checks. */
  grader: z.string().trim().min(1).max(PROMPT_LIMITS.modelChars).nullable().default(null),
});
export type EvalInput = z.infer<typeof EvalInput>;

/**
 * promptfoo reads all it's given as templates (Nunjucks), where `{{my-var}}` is a sum and `{# … #}` is left out, and a value that
 * starts `file:` is a file to read. A model has to get the very text the Playground sends, so only our variables are written as its,
 * and the rest is marked as plain text. When a name or a value would be read as something else, the values go in as one object,
 * which it doesn't look into. They're still there by name, for a check in JavaScript.
 */
const WHOLE = "_values";
const plainName = (name: string) => /^(?!(?:true|false|none|null|and|or|not|in|is|if|else|env)$)\w+$/i.test(name) && name !== WHOLE;
const plainValue = (value: string) => !/\{\{|^(?:file|package):|\n$/.test(value);

function forPromptfoo(cases: EvalInput["cases"]) {
  const names = new Set(cases.flatMap((test) => Object.keys(test.values)));
  // One without a value in some case stays as it's written there, as in the Playground.
  const filled = cases.map((test) => Object.fromEntries([...names].map((name) => [name, test.values[name] ?? `{{${name}}}`])));
  const plain = [...names].every(plainName) && filled.every((values) => Object.values(values).every(plainValue));
  const literal = (text: string) => text.replace(/\{(?=[{%#]|$)|#(?=\})/g, "{{ '$&' }}");
  const template = (text: string) => {
    let made = "";
    let from = 0;
    for (const { 0: whole, 1: name, index } of text.matchAll(PROMPT_VARIABLE)) {
      if (!names.has(name!)) continue;
      made += literal(text.slice(from, index)) + (plain ? `{{${name}}}` : `{{ ${WHOLE}['${name}'] }}`);
      from = index + whole.length;
    }
    return made + literal(text.slice(from));
  };
  return {
    template,
    /** A check's own `file:` is text to look for too. */
    check: (text: string) => template(text).replace(/^(?=(?:file|package):)/, "{{ '' }}"),
    vars: filled.map((values) => (plain ? values : { ...Object.fromEntries(Object.entries(values).filter(([, value]) => !/^(?:file|package):/.test(value))), [WHOLE]: values })),
  };
}

/** A promptfoo config, the same whether it's run here or copied out to run anywhere. Each column's label is its id, to tell the results apart. */
export function promptfooConfig(input: EvalInput) {
  const { template, check, vars } = forPromptfoo(input.cases);
  const turns = [...(input.system ? [{ role: "system", content: input.system }] : []), ...input.messages].map(({ role, content }) => ({ role, content: template(content) }));
  const assertion = ({ type, value }: EvalInput["cases"][number]["checks"][number]) => {
    if (type === "latency") return { type, threshold: Number(value) };
    return checkNeedsValue(type) ? { type, value: check(value) } : { type };
  };
  return {
    description: "From CodeChatter's Prompts tool",
    // Over several lines, as a prompt on one line with a / or a * in it is taken for the name of a file.
    prompts: [{ label: "prompt", raw: JSON.stringify(turns, null, 1) }],
    providers: input.columns.map((column) => ({
      id: `openai:chat:${column.model}`,
      label: column.id,
      config: {
        ...(column.temperature !== null && { temperature: column.temperature }),
        ...(column.maxTokens !== null && { max_tokens: column.maxTokens }),
        ...(column.json && { response_format: { type: "json_object" } }),
      },
    })),
    ...(input.grader && { defaultTest: { options: { provider: `openai:chat:${input.grader}` } } }),
    tests: input.cases.map((test, index) => ({ description: test.name, vars: vars[index]!, assert: test.checks.map(assertion) })),
    evaluateOptions: { maxConcurrency: input.oneAtATime ? 1 : 4 },
  };
}

/** One test case on one column. */
export type EvalCell = {
  caseId: string;
  columnId: string;
  pass: boolean;
  /** The call itself failed, rather than a check on its answer. */
  error: string | null;
  output: string;
  failed: Array<{ type: string; value: string; reason: string }>;
  latencyMs: number | null;
  inputTokens: number;
  outputTokens: number;
};

export type EvalReport = { cells: EvalCell[]; passed: number; failed: number; errors: number; inputTokens: number; outputTokens: number; ms: number };

/** POST /api/rooms/:roomId/evals answers with these, one JSON object per line. `calls` is how many have gone through the gateway so far. */
export type EvalEvent = { type: "progress"; calls: number } | { type: "done"; report: EvalReport } | { type: "error"; message: string };
