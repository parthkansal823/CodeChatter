/**
 * Werk: n8n's open-source agent (Apache-2.0), run in the room's sandbox on the room's files with the room's AI, through the AI
 * gateway. This is what's sent, what comes back while it works, and the reading of Werk's own events.
 */
import { z } from "zod";

export const WERK_LIMITS = { taskChars: 8_000, turns: 6, answerChars: 6_000, steps: 40, minutes: 20, outputChars: 4_000, titleChars: 160, actions: 60, files: 200 } as const;

/** "look" reads the room's files and answers; "change" also edits them and runs commands. */
export const WERK_MODES = ["look", "change"] as const;
export type WerkMode = (typeof WERK_MODES)[number];

export const WerkInput = z.object({
  task: z.string().trim().min(1, "Say what Werk should do.").max(WERK_LIMITS.taskChars, "That's too long. Put the details in a file, and ask Werk to read it."),
  mode: z.enum(WERK_MODES).default("look"),
  /** What was asked and answered before, oldest first: each run of Werk starts fresh. */
  earlier: z.array(z.object({ task: z.string().max(WERK_LIMITS.taskChars), answer: z.string().max(WERK_LIMITS.answerChars) })).max(WERK_LIMITS.turns).default([]),
  /** The edits this browser has seen, so Werk reads files with them in. */
  stateVector: z.string().max(100_000).optional(),
});
export type WerkInput = z.infer<typeof WerkInput>;

/** One thing a step did: read a file, ran a command. */
export type WerkAction = { kind: "read" | "search" | "edit" | "run" | "other"; subject: string; ok: boolean; output?: string };
export type WerkFile = { path: string; how: "edited" | "written" };

export type WerkEvent =
  | { type: "text"; text: string }
  | { type: "step"; id: string; title: string }
  | { type: "step-done"; id: string; title: string; ok: boolean; problem?: string; actions: WerkAction[]; files: WerkFile[] }
  /** Sent now and then while nothing else is, to keep the connection open. */
  | { type: "beat" }
  | { type: "done"; answer: string; ms: number }
  | { type: "error"; message: string };

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const words = (value: unknown): string => (typeof value === "string" ? value : "");
const count = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) ? value : 0);
const cut = (value: string, most: number) => (value.length > most ? `${value.slice(0, most)}…` : value);

const KINDS: Record<string, WerkAction["kind"]> = { read_file: "read", read_image: "read", list_files: "read", search: "search", edit_file: "edit", multi_edit: "edit", write_file: "edit", run_command: "run" };

function actionsOf(steps: unknown): WerkAction[] {
  if (!Array.isArray(steps)) return [];
  return steps.filter(isObject).slice(0, WERK_LIMITS.actions).map((step) => {
    const kind = KINDS[words(step.tool)] ?? "other";
    const output = kind === "run" ? cut(words(step.output).trim(), WERK_LIMITS.outputChars) : "";
    return { kind, subject: cut(words(step.subject) || words(step.tool), 400), ok: step.status === "ok" && (step.exitCode === undefined || step.exitCode === 0), ...(output && { output }) };
  });
}

function filesOf(edits: unknown): WerkFile[] {
  if (!Array.isArray(edits)) return [];
  const files = new Map<string, WerkFile>();
  for (const edit of edits.filter(isObject)) {
    const path = words(edit.path).replace(/^\.\//, "");
    if (path && files.size < WERK_LIMITS.files) files.set(path, { path, how: edit.kind === "write" ? "written" : "edited" });
  }
  return [...files.values()];
}

/** Werk puts its script's title in the summary, and the reason after it when it failed. */
const problemIn = (summary: string) => (/"read-only" approval policy/.test(summary) ? "It may only look, so this wasn't done." : undefined) ?? summary.replace(/^run_script failed(?: \([^)]*\))?:\s*/, "").replace(/^Error:\s*/, "");

/** Why a run ended without an answer, in words for the person who asked. */
function failure(result: Record<string, unknown>): string {
  const said = isObject(result.error) ? words(result.error.message) : words(result.error);
  if (result.status === "step_limit" || /step limit|max(?:imum)?[ -]steps/i.test(said)) return `Werk stopped after ${WERK_LIMITS.steps} steps without finishing. Ask it to carry on, or give it a smaller task.`;
  return said ? `Werk couldn't finish: ${cut(said, 600)}` : "Werk stopped before it finished. Try again.";
}

/** Reads one line of `werk --output stream-json`. Null for the ones with nothing to show. */
export function readWerkLine(line: string): WerkEvent | null {
  let event: unknown;
  try {
    event = JSON.parse(line);
  } catch {
    return null;
  }
  if (!isObject(event)) return null;
  const id = words(event.callId);
  switch (event.type) {
    case "assistant.delta":
      return words(event.text) ? { type: "text", text: words(event.text) } : null;
    case "tool.started": {
      // It's told of twice: as the model starts writing the call, and with what's in it.
      if (!id || !isObject(event.input)) return null;
      return { type: "step", id, title: cut(words(event.input.title) || words(event.tool).replaceAll("_", " "), WERK_LIMITS.titleChars) };
    }
    case "tool.finished": {
      if (!id) return null;
      const ok = event.ok === true;
      const summary = words(event.summary);
      return {
        type: "step-done",
        id,
        title: cut(summary.replace(/ \(\d+ calls?, [^)]*\)$/, ""), WERK_LIMITS.titleChars),
        ok,
        ...(!ok && { problem: cut(problemIn(summary) || "It didn't work.", 600) }),
        actions: actionsOf(event.scriptSteps),
        files: filesOf(event.fileEdits),
      };
    }
    case "cli.result": {
      if (event.status !== "completed") return { type: "error", message: failure(event) };
      // Its own token count is left out: it's nothing here, as the gateway does the counting, for the room's usage.
      return { type: "done", answer: words(event.text), ms: count(event.durationMs) };
    }
    default:
      return null;
  }
}

/** The prompt for a run: the task, after what was said before it. */
export function werkPrompt(input: Pick<WerkInput, "task" | "earlier">): string {
  if (!input.earlier.length) return input.task;
  const before = input.earlier.map((turn) => `They asked:\n${turn.task}\n\nYou answered:\n${turn.answer}`).join("\n\n---\n\n");
  return `Earlier in this conversation, for context (the files may have changed since):\n\n${before}\n\n---\n\nNow they ask:\n${input.task}`;
}
