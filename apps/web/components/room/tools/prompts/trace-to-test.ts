/**
 * A call from Traces as a test case for Evals. If one of the room's prompts says the same, but for its variables, the case goes there
 * with the values the call had. Otherwise the call becomes a prompt of its own, with its last message as the variable.
 */
import { EVAL_LIMITS, hasTraceGap, HIDDEN_MARK, PROMPT_VARIABLE, promptVariables, REMOVED_SECRET, renderPrompt, TRACE_LIMITS, type AiTrace, type EvalCheckType } from "@codechatter/contracts";
import { randomId } from "@codechatter/workspace-model";
import type * as Y from "yjs";

import { addCase, readCases } from "./evals-model";
import { createPrompt, promptsOf, readPrompts, readPromptText, type PromptText } from "./model";

type Turns = Pick<PromptText, "system" | "messages">;
export type TestPlace =
  | { kind: "prompt"; id: string; name: string; values: Record<string, string>; full: boolean }
  | { kind: "new"; name: string; prompt: PromptText };

/** What was sent, as a prompt here can say it. Null for one it can't: with a tool's results in it, or that doesn't end with the user. */
export function turnsOf(input: NonNullable<AiTrace["input"]>): Turns | null {
  // OpenAI's newer models call the system's message the developer's.
  const told = input[0]?.role === "system" || input[0]?.role === "developer";
  const system = told ? input[0]!.content : "";
  const messages: Turns["messages"] = [];
  for (const { role, content } of told ? input.slice(1) : input) {
    if (role !== "user" && role !== "assistant") return null;
    messages.push({ role, content });
  }
  const last = messages.at(-1);
  return last?.role === "user" && last.content.trim() ? { system, messages } : null;
}

/** The values that turn this template into this text, adding to those already found. False when none do. */
function fill(template: string, text: string, values: Record<string, string>): boolean {
  let at = 0;
  let from = 0;
  let name: string | null = null;
  const reach = (literal: string, last: boolean) => {
    const start = name === null ? at : last ? text.length - literal.length : literal ? text.indexOf(literal, at) : -1;
    if (start < at || !text.startsWith(literal, start) || (last && start + literal.length !== text.length)) return false;
    if (name !== null) values[name] ??= text.slice(at, start);
    at = start + literal.length;
    return true;
  };
  for (const { 0: whole, 1: next, index } of template.matchAll(PROMPT_VARIABLE)) {
    if (!reach(template.slice(from, index), false)) return false;
    name = next!;
    from = index + whole.length;
  }
  return reach(template.slice(from), true);
}

/** The values with which this prompt sends just what the call did, or null. */
export function valuesFor(prompt: PromptText, turns: Turns): Record<string, string> | null {
  const pairs = [[prompt.system, turns.system], ...prompt.messages.map(({ content }, index) => [content, turns.messages[index]?.content ?? ""])] as Array<[string, string]>;
  if (prompt.messages.length !== turns.messages.length || prompt.messages.some(({ role }, index) => role !== turns.messages[index]!.role)) return null;
  const values: Record<string, string> = {};
  if (!pairs.every(([template, text]) => fill(template, text, values))) return null;
  // A case's empty value means the prompt's own, and a variable used twice has to be the same both times: what would be sent decides.
  const sent = { ...values };
  for (const [name, value] of Object.entries(prompt.values)) sent[name] ||= value;
  if (!pairs.every(([template, text]) => renderPrompt(template, sent) === text)) return null;
  // One that had no value was sent as it's written, and will be again.
  const unfilled = (name: string, value: string) => !(name in prompt.values) && renderPrompt(value, { [name]: "" }) === "" && value !== "";
  return Object.fromEntries(Object.entries(values).filter(([name, value]) => !unfilled(name, value)));
}

/** The start of a text, on one line. */
function firstWords(text: string, most: number): string {
  const line = text.trim().replace(/\s+/g, " ");
  return line.length <= most ? line : `${line.slice(0, most).replace(/[\s.,;:]+\S*$/, "")}…`;
}

/** Where a test made from this call would go. */
export function placeFor(doc: Y.Doc, turns: Turns): TestPlace {
  let best: { id: string; name: string; values: Record<string, string>; own: number } | null = null;
  for (const { id, name } of readPrompts(doc)) {
    const prompt = readPromptText(promptsOf(doc).get(id)!);
    const values = valuesFor(prompt, turns);
    if (!values) continue;
    // With several, the one that says most of it itself.
    const own = [prompt.system, ...prompt.messages.map(({ content }) => content)].join("").replace(PROMPT_VARIABLE, "").length;
    if (!best || own > best.own) best = { id, name, values, own };
  }
  if (best) return { kind: "prompt", id: best.id, name: best.name || "Untitled", values: best.values, full: readCases(promptsOf(doc).get(best.id)!).length >= EVAL_LIMITS.cases };
  const taken = promptVariables([turns.system, ...turns.messages.map(({ content }) => content)]);
  let input = "input";
  for (let number = 2; taken.includes(input); number++) input = `input${number}`;
  const last = turns.messages.at(-1)!.content;
  return {
    kind: "new",
    name: firstWords(turns.system || last, 48),
    prompt: { system: turns.system, messages: [...turns.messages.slice(0, -1), { role: "user", content: `{{${input}}}` }], values: { [input]: last } },
  };
}

export const testName = (turns: Turns) => firstWords(turns.messages.at(-1)!.content, 60);

/** Adds the test, and gives the id of the prompt it's in. */
export function addTest(doc: Y.Doc, place: TestPlace, test: { name: string; check: { type: EvalCheckType; value: string } }, model: string): string {
  return doc.transact(() => {
    const id = place.kind === "prompt" ? place.id : createPrompt(doc, { name: place.name, ...place.prompt, columns: [{ id: randomId(), model, temperature: null, maxTokens: null, json: false }] });
    addCase(promptsOf(doc).get(id)!, test.name, { values: place.kind === "prompt" ? place.values : place.prompt.values, check: test.check });
    return id;
  });
}

/** Whether the answer the call got passes this check. Null when that can't be told without running it. */
export function answerPasses(trace: Pick<AiTrace, "output" | "status" | "totalMs">, type: EvalCheckType, value: string): boolean | null {
  const wanted = value.trim();
  if (type === "latency") return /^\d+$/.test(wanted) ? trace.totalMs <= Number(wanted) : null;
  const answer = trace.output;
  if (!answer || trace.status !== "ok" || hasTraceGap(answer) || wanted.search(PROMPT_VARIABLE) !== -1) return null;
  if (type === "is-json") {
    try {
      JSON.parse(answer);
      return true;
    } catch {
      return false;
    }
  }
  if (!wanted) return null;
  if (type === "contains") return answer.includes(wanted);
  if (type === "icontains") return answer.toLowerCase().includes(wanted.toLowerCase());
  if (type === "not-contains") return !answer.includes(wanted);
  if (type === "equals") return answer === wanted;
  return null;
}

/** What someone should know before a call becomes a test. */
export function testNotes(trace: Pick<AiTrace, "source" | "input" | "output" | "status">): string[] {
  const texts = trace.input?.map(({ content }) => content) ?? [];
  return [
    trace.source === "chat" && "Only you can read this conversation. Everyone in the room can read the test.",
    trace.source === "gateway" && "Everyone in the room can read the test, also people who can't run code here and so can't see this call.",
    texts.some(hasTraceGap) && "The middle of a long text wasn't kept, so the test has a gap in it. Paste the rest in, if it matters.",
    texts.length >= TRACE_LIMITS.messages && "Only the last messages of a long conversation are kept, so the test may start in the middle of it.",
    texts.some((text) => text.includes(REMOVED_SECRET) || HIDDEN_MARK.test(text)) && "Something that looked like a secret was taken out, and the test has what stands in for it.",
    trace.status === "ok" && !trace.output && "The answer had no text, which is how a model asks for a tool. A test can't give it any tools.",
  ].filter((note) => note !== false);
}
