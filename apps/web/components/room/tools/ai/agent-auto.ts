import { isPrivateFile, type AgentAction, type AgentLevel } from "@codechatter/contracts";

import { isDecided, type ActionStep } from "./agent-runner";
import type { ChatEntry, StepState } from "./history";

/*
 * The agent working by itself: which of its steps go ahead without asking, and when it stops for
 * the person to look. Only decisions are here, so they can be tested; use-agent.ts carries them out.
 */

/** The answers it may give in a row with nobody deciding anything. */
export const MOST_TURNS = 12;
/** The same failure this many times in a row means it isn't getting anywhere. */
export const SAME_FAILURE = 3;

/** What a decision depends on besides the step. */
export type Surroundings = {
  level: AgentLevel;
  /** A file's text now, or undefined when there's no such file. */
  text: (path: string) => string | undefined;
  /** The names of the others who have this file open. */
  openBy: (path: string) => string[];
  /** Whether a file is still as the AI last saw it. It sends whole files, so a change made from an older one would undo what was typed since. */
  asSeen: (path: string) => boolean;
  /** Why this person can't do it at all (a viewer, no Run rights), or null. */
  blocked: (action: AgentAction) => string | null;
};

const isChange = (action: AgentAction): action is Extract<AgentAction, { content: string }> => action.kind === "edit" || action.kind === "create";
/** Files that start things when they're saved: the room's setup, automations, GitHub's workflows. */
const STARTS_THINGS = /(^|\/)room\.json$|\.flow\.json$|^pipelines\/|^\.github\/|^\.devcontainer(\/|\.json$)/i;
/** Models sometimes write "the rest stays the same" instead of the rest. Shorter files are quick to put back. */
const WORTH_CHECKING_LINES = 20;

/** The words models leave in place of code they didn't write out again. */
const LEFT_OUT = /(\.\.\.|…)\s+.{0,20}\b(rest|remaining|existing|unchanged|omitted)\b|\b(rest|remainder) of (the|this|your) (code|file|class|function)\b|\b(existing|previous) code (here|stays|remains|unchanged)\b/i;

const people = (names: string[]) => (names.length > 2 ? `${names[0]} and ${names.length - 1} others have` : names.length === 2 ? `${names[0]} and ${names[1]} have` : `${names[0]} has`);

/** Why this step waits for the person: null when it goes ahead by itself, "" when waiting is simply what they chose. */
export function whyAsk(action: AgentAction, { level, text, openBy, blocked }: Surroundings): string | null {
  const cannot = blocked(action);
  if (cannot) return cannot;
  if (level === "ask") return "";
  if (action.kind === "read") return isPrivateFile(action.path) ? "It may hold secrets. The AI would see their names, not the values." : null;
  if (!isChange(action)) return null;
  if (level !== "edits") return "";
  if (isPrivateFile(action.path)) return "It may hold secrets.";
  if (STARTS_THINGS.test(action.path)) return "It decides what starts by itself in this room.";
  const others = openBy(action.path);
  if (others.length > 0) return `${people(others)} this file open.`;
  const now = text(action.path);
  if (now === undefined) return null;
  const before = now.split("\n").length;
  if (before >= WORTH_CHECKING_LINES && action.content.split("\n").length < before / 2) return "It takes out more than half of the file.";
  if (LEFT_OUT.test(action.content) && !LEFT_OUT.test(now)) return "It seems to leave part of the file out.";
  return null;
}

/** For the AI: its change was made from an older version of the file, and the newer one goes with this. */
export const outOfDate = (path: string): StepState => ({
  state: "failed",
  note: `${path} not changed: it isn't as you last saw it. It's attached as it is now, so send the edit again from that.`,
  auto: true,
});

export type NextStep =
  | { kind: "do"; step: ActionStep }
  /** Its change is from an older version of the file, which the AI can put right by itself. */
  | { kind: "stale"; step: ActionStep }
  /** It has nothing to go on, as a change before it didn't happen. */
  | { kind: "pass"; step: ActionStep; note: string }
  | { kind: "wait"; step: ActionStep; why: string };

/** The step to take next, in the order the agent gave them; null when one is under way or all are decided. */
export function nextStep(steps: ActionStep[], states: Record<number, StepState>, surroundings: Surroundings): NextStep | null {
  let lost: string | null = null;
  for (const step of steps) {
    const state = states[step.index];
    if (isDecided(state)) {
      if (isChange(step.action) && state!.state !== "done") lost = step.action.path;
      continue;
    }
    if (state?.state === "running") return null;
    if (lost && (step.action.kind === "run" || step.action.kind === "test")) return { kind: "pass", step, note: `Not run, as the change to ${lost} didn't go in.` };
    if (!step.complete) return { kind: "wait", step, why: "The answer stopped before this step was complete." };
    const why = whyAsk(step.action, surroundings);
    if (why !== null) return { kind: "wait", step, why };
    if (isChange(step.action) && surroundings.text(step.action.path) !== undefined && !surroundings.asSeen(step.action.path)) return { kind: "stale", step };
    return { kind: "do", step };
  }
  return null;
}

/** What went wrong in a step, the same words for the same failure: numbers left out, as times and addresses change. Null when nothing did. */
export function failureOf({ action }: ActionStep, state: StepState | undefined): string | null {
  if (!state || state.state === "skipped") return null;
  const note = state.note ?? "";
  if (state.state !== "failed") {
    if (action.kind === "run" && / exit code 0$/.test(note)) return null;
    if (action.kind === "test" && (/: (\d+) of \1 passed$/.test(note) || note.includes("no saved test cases"))) return null;
    if (action.kind !== "run" && action.kind !== "test") return null;
  }
  const last = (state.detail ?? "").split("\n").findLast((line) => line.trim()) ?? "";
  return `${action.kind} ${action.path}: ${note} ${last}`.replace(/\d+/g, "#").trim();
}

/** The task in hand: the agent's answers since the person last wrote something, oldest first. */
export function taskAnswers(entries: ChatEntry[]): ChatEntry[] {
  const start = entries.findLastIndex((entry) => entry.role === "user" && !entry.auto);
  return entries.slice(start + 1).filter((entry) => entry.role === "assistant" && entry.mode === "agent");
}

export type Pause = "turns" | "same";

/** Whether it should stop for the person to look, before it sends its results and carries on. */
export function whyPause(entries: ChatEntry[], stepsOf: (entry: ChatEntry) => ActionStep[]): Pause | null {
  const answers = taskAnswers(entries);
  // What came before the person last had a hand in it doesn't count.
  const since = answers.findLastIndex((entry) => entry.carriedOn || Object.values(entry.steps ?? {}).some((state) => isDecided(state) && !state.auto));
  // Carry on gives it a fresh start after the answer it's on; deciding a step does from that answer.
  const alone = answers.slice(since + 1);
  const failures = alone.map((entry) => {
    const steps = stepsOf(entry);
    const checked = steps.some(({ action, index }) => (action.kind === "run" || action.kind === "test") && entry.steps?.[index]?.state !== "skipped");
    const found = steps.map((step) => failureOf(step, entry.steps?.[step.index])).filter((failure) => failure !== null);
    // An answer that only read or changed files says nothing about whether it works now.
    return found.length > 0 ? found.sort().join("\n") : checked ? "" : null;
  });
  const seen = failures.filter((failure) => failure !== null).slice(-SAME_FAILURE);
  if (seen.length === SAME_FAILURE && seen[0] !== "" && seen.every((failure) => failure === seen[0])) return "same";
  return alone.length >= MOST_TURNS ? "turns" : null;
}

export const PAUSED: Record<Pause, string> = {
  same: "The same error came back three times, so it stopped. Tell it something it doesn't know, or let it try again.",
  turns: `It's answered ${MOST_TURNS} times by itself. Look at what it's done before it carries on.`,
};

/** What it did in a task: the files it changed, and how often it ran something. */
export function whatItDid(answers: ChatEntry[], stepsOf: (entry: ChatEntry) => ActionStep[]): { files: string[]; runs: number; alone: boolean } {
  const files = new Set<string>();
  let runs = 0;
  let alone = false;
  for (const entry of answers) {
    for (const { action, index } of stepsOf(entry)) {
      const state = entry.steps?.[index];
      if (state?.state !== "done") continue;
      alone ||= state.auto === true;
      if (isChange(action) && state.fileId) files.add(action.path);
      if (action.kind === "run" || action.kind === "test") runs += 1;
    }
  }
  return { files: [...files], runs, alone };
}

/**
 * The files its next answer needs to see as they are now: the ones it read or changed in this task,
 * newest first. What it read is only in the message that carried it, so without this it would forget.
 * A change that didn't go in counts too, as it may be from an older version of the file. One that may
 * hold secrets goes once, with the answer the person allowed it for.
 */
export function filesInPlay(answers: ChatEntry[], stepsOf: (entry: ChatEntry) => ActionStep[]): string[] {
  const paths = answers.flatMap((entry, i) => stepsOf(entry).flatMap(({ action, index }) => {
      const state = entry.steps?.[index]?.state;
      if (isPrivateFile(action.path) && i < answers.length - 1) return [];
      return isChange(action) ? (state === "done" || state === "failed" ? [action.path] : []) : action.kind === "read" && state === "done" ? [action.path] : [];
    }));
  return [...new Set(paths.reverse())];
}
