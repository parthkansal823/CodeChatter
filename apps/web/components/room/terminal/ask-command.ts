/** Asking the AI for a terminal command: what's sent, the command read out of the answer, and what a command could do harm to. It's only ever shown: a person runs it. */
import { AI_LIMITS, type AiChatInput } from "@codechatter/contracts";

const PATHS = 200;
const LINES = 60;

/** Text from a terminal's buffer, its empty end cut off and its last lines kept. */
export function lastLines(lines: string[]): string {
  const text = lines.map((line) => line.trimEnd()).join("\n").trimEnd();
  return text.split("\n").slice(-LINES).join("\n").slice(-AI_LIMITS.terminalChars);
}

export function commandRequest(wish: string, paths: string[], screen: string): Pick<AiChatInput, "mode" | "messages" | "context"> {
  const nearest = [...paths].sort((a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b)).slice(0, PATHS);
  return { mode: "command", messages: [{ role: "user", content: wish }], context: { runOutput: false, paths: nearest, ...(screen && { terminal: screen }) } };
}

export type Suggestion = { command: string; why: string; risk: string | null };

const sentence = (value: unknown) => (typeof value === "string" ? value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\s]+/gu, " ").trim().slice(0, 300) : "");

/**
 * The command in an answer. Null when it isn't one that can be shown whole: a second line would run unseen, and a control or invisible character
 * can press keys in the terminal or make a command read as another. `why` alone is the model saying it can't.
 */
export function suggestionFrom(answer: string): Suggestion | { command: null; why: string } | null {
  const from = answer.indexOf("{");
  const to = answer.lastIndexOf("}");
  if (from < 0 || to < from) return null;
  let said: Record<string, unknown>;
  try {
    said = JSON.parse(answer.slice(from, to + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }
  const why = sentence(said.why);
  const command = typeof said.command === "string" ? said.command.trim().replace(/^\$ /, "") : "";
  if (!command) return why ? { command: null, why } : null;
  if (command.length > 1000 || !canBeTyped(command)) return null;
  return { command, why, risk: riskOf(command) ?? (sentence(said.risk) || null) };
}

/** One line, with nothing in it that can't be seen. */
export const canBeTyped = (command: string) => command.trim() !== "" && !/[\p{Cc}\p{Cf}\p{Co}\p{Zl}\p{Zp}]/u.test(command);

/** What we look for ourselves, whatever the model says about it. Warnings only: a command can do harm in ways no list has. */
const RISKS: Array<[RegExp, string]> = [
  [/\brm\s+(?:-\S+\s+)*-\w*[rRf]|\brm\s+--(?:recursive|force)|\bfind\b.*\s-delete\b|\bshred\b|\btruncate\b/, "This deletes files. They may not come back."],
  [/\bgit\s+(?:\S+\s+)*?(?:reset\s+(?:\S+\s+)*--hard|clean\s+-\w*[fdx]|checkout\s+(?:\S+\s+)*(?:--\s|\.(?:\s|$))|restore\b|stash\s+(?:drop|clear)|branch\s+-D)/, "This throws away changes that aren't committed, or a branch."],
  [/\bgit\s+(?:\S+\s+)*?(?:push\s+(?:\S+\s+)*(?:-f\b|--force)|filter-branch|filter-repo|rebase\b|commit\s+(?:\S+\s+)*--amend)/, "This rewrites git's history, which others may already have."],
  [/\b(?:curl|wget)\b[^|]*\|\s*(?:sudo\s+)?(?:ba|z|da|k)?sh\b|\b(?:curl|wget)\b[^|]*\|\s*(?:python\d?|node|perl|ruby)\b|\b(?:ba|z)?sh\s+<\(\s*(?:curl|wget)|\beval\b/, "This runs a script from somewhere else, without anyone reading it first."],
  [/\b(?:drop|truncate)\s+(?:table|database|schema)\b|\bdelete\s+from\b|\bflush(?:all|db)\b|\bdropDatabase\b/i, "This deletes data from a database."],
  [/\bmkfs|\bdd\s+.*\bof=|\bchmod\s+(?:-\w*R|.*\b777\b)|\bchown\s+-\w*R/, "This changes a disk, or who may use many files at once."],
  [/\bkill(?:all)?\b|\bpkill\b|\btmux\s+kill/, "This stops programs that are running, which others in the room may be using."],
  [/\bcurl\b.*\s(?:-d|--data\S*|-F|--form|-T|--upload-file)\b|\b(?:scp|rsync|nc|ncat)\b|\b(?:npm|pnpm|yarn|cargo|twine|gem)\s+(?:publish|upload|push)\b/, "This sends something out of the room."],
  [/(?:^|[^>&\d])>\s*(?!\/dev\/null|&|>)[\w./~-]+/, "This writes over a file, if it's already there."],
];

export function riskOf(command: string): string | null {
  return RISKS.find(([pattern]) => pattern.test(command))?.[1] ?? null;
}
