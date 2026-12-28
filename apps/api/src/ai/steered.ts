import { type AiChatInput, type Steered, steeringIn } from "@codechatter/contracts";

import { plainTerminalText, type RunContext, type SummaryContext } from "./context.js";

/** Enough to act on: the person can't do much with a longer list. */
const MOST = 8;

/** What the agent's own steps found out, as its panel sends it (agent-runner.ts). Everything else in a person's turn is the person's. */
const RESULTS = /^<results\b/;

/**
 * The places in a request that have text written to steer an AI: the first in each. Everything the model is given is looked at, but not what the
 * person wrote themselves.
 */
export function steeredIn({ mode, messages, context }: AiChatInput, { run, summary }: { run?: RunContext; summary?: SummaryContext }): Steered[] {
  const found: Steered[] = [];
  const look = (where: string, text: string | null | undefined, { file = false, from = 1 } = {}) => {
    if (!text || found.length >= MOST) return;
    const steering = steeringIn(text, file ? where : "");
    if (!steering) return;
    const line = steering.line + from - 1;
    // The open file can be the selection's and one of those it read too.
    if (!found.some((other) => other.where === where && other.quote === steering.quote)) found.push({ ...steering, line, where, file });
  };

  if (context.file) look(context.file.path, context.file.text, { file: true });
  if (context.selection) look(context.selection.path, context.selection.text, { file: true, from: context.selection.startLine });
  for (const file of context.extraFiles ?? []) look(file.path, file.text, { file: true });
  for (const passage of context.retrieved ?? []) look(passage.path, passage.text, { file: true, from: passage.start });
  for (const file of context.project?.files ?? []) look(file.path, file.text, { file: true });
  for (const outline of context.project?.outlines ?? []) look(outline.path, outline.lines.join("\n"));
  look("what the project's tools found", context.project?.facts.join("\n"));
  look("a file's name", [...(context.paths ?? []), ...(context.project?.tree ?? [])].join("\n"));
  if (run?.status === "ok" && run.snapshot.run) look("the last run's output", plainTerminalText(run.snapshot.output));
  if (context.terminal) look("the terminal", plainTerminalText(context.terminal));
  if (context.database) for (const text of [context.database.schema, context.database.query, context.database.error]) look("the database", text);
  if (context.data) {
    const { summary: numbers, sample } = context.data;
    look("the data", [sample.columns.join("\n"), ...sample.rows.map((row) => row.map((value) => value ?? "").join("\n")), JSON.stringify(numbers.columns)].join("\n"));
  }
  if (summary) {
    look("the room's chat", summary.chat);
    look("the room's changes", `${summary.activity}\n${summary.changes}`);
  }
  const asked = messages.at(-1)!.content;
  if (mode === "agent" && RESULTS.test(asked)) look("what a step printed", asked);
  return found;
}
