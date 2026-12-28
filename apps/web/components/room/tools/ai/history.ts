import { AI_LIMITS, type AiMode, type AiTokenCount, type AiTurn, type DataSummary, type Steered } from "@codechatter/contracts";

/** Where an Edit answer applies: the selection that was sent (or the whole file) and a fingerprint of its text. */
export type EditTarget = {
  fileId: string;
  path: string;
  /** Yjs relative positions as JSON, so the range follows other people's edits; null means the whole file. */
  range: { from: unknown; to: unknown } | null;
  /** Fingerprint of the text that was sent, to notice if it changed while the AI worked. */
  fingerprint: string;
};

/** What happened to one action the agent proposed. */
export type StepState = {
  state: "pending" | "running" | "done" | "failed" | "skipped";
  /** One line, for the person and for the AI's next message. */
  note?: string;
  /** Program output or failing test cases, trimmed. */
  detail?: string;
  /** The file an approved edit or create touched, so Undo can reverse it. */
  fileId?: string;
  /** The step made the file, so Undo moves it to the trash instead of reverting text. */
  created?: boolean;
  /** The agent went ahead by itself, as the person lets it. */
  auto?: true;
};

export type ChatEntry = {
  id: string;
  role: "user" | "assistant";
  content: string;
  mode: AiMode;
  /** What was attached, as short labels ("main.py", "Run output"). */
  context?: string[];
  image?: boolean;
  status?: "streaming" | "done" | "stopped" | "cut" | "refused" | "error";
  error?: string;
  usage?: AiTokenCount;
  /** The keys and passwords the AI wasn't shown for this answer, by name. */
  hidden?: { count: number; names: string[] };
  /** Where what the AI was given for this answer is written to steer an AI. */
  steered?: Steered[];
  /** Edit mode. */
  target?: EditTarget;
  edit?: "applied" | "rejected" | "undone";
  /** Agent mode: a decision per proposed action, by its position in the answer. */
  steps?: Record<number, StepState>;
  /** The agent's step results were already sent back. */
  followedUp?: boolean;
  /** Agent mode: the files the AI was given for this answer, whole, as fingerprints by path. */
  seen?: Record<string, string>;
  /** A message of the agent's own step results, not something the person wrote. */
  auto?: true;
  /** The person let the agent carry on after this answer. */
  carriedOn?: true;
  /** Codebase mode: what the search found, for the person to check, and what to know about the search. */
  passages?: Array<{ path: string; start: number; end: number; name: string; text: string; found: "both" | "meaning" | "words" }>;
  searchNote?: string;
  /** Data mode: the numbers the answer was given. */
  numbers?: DataSummary;
  /** Summary mode: it was posted to the room's chat, so it isn't offered again. */
  posted?: boolean;
};

type Stored = { mode: AiMode; entries: ChatEntry[] };

const key = (roomId: string) => `cc-ai:${roomId}`;
const KEEP_ENTRIES = 80;

const settled = (steps: Record<number, StepState>): Record<number, StepState> =>
  Object.fromEntries(Object.entries(steps).map(([index, step]) => [index, step.state === "running" ? { ...step, state: "failed", note: "The AI panel closed before this finished." } : step]));

/** This tab's conversation for a room. sessionStorage: it survives reloads, not closing the tab. */
export function loadHistory(roomId: string): Stored | null {
  try {
    const raw = sessionStorage.getItem(key(roomId));
    if (!raw) return null;
    const stored = JSON.parse(raw) as Stored;
    // An answer that was streaming when the page closed is finished as stopped, and a step that was running has no result to wait for.
    const entries = stored.entries.map((e) => ({ ...e, ...(e.status === "streaming" && { status: "stopped" as const }), ...(e.steps && { steps: settled(e.steps) }) }));
    return { mode: stored.mode, entries };
  } catch {
    return null;
  }
}

export function saveHistory(roomId: string, stored: Stored): void {
  try {
    sessionStorage.setItem(key(roomId), JSON.stringify({ mode: stored.mode, entries: stored.entries.slice(-KEEP_ENTRIES) }));
  } catch {
    // Storage full or blocked: the conversation still works, it just won't survive a reload.
  }
}

export function clearHistory(roomId: string): void {
  try {
    sessionStorage.removeItem(key(roomId));
  } catch {
    // Nothing to clear.
  }
}

const HISTORY_TURNS = 20;
const HISTORY_CHARS = 40_000;

/** The turns worth sending: answered exchanges only, newest last, within the request size limits. */
export function turnsToSend(entries: ChatEntry[]): AiTurn[] {
  const usable = entries.filter((e) => e.content.trim() && e.status !== "error");
  const turns: AiTurn[] = [];
  let size = 0;
  for (let i = usable.length - 1; i >= 0 && turns.length < HISTORY_TURNS; i--) {
    const entry = usable[i]!;
    let content = entry.content;
    if (content.length > AI_LIMITS.messageChars) content = `${content.slice(0, AI_LIMITS.messageChars - 40)}\n… (trimmed)`;
    if (turns.length > 0 && size + content.length > HISTORY_CHARS) break;
    turns.unshift({ role: entry.role, content });
    size += content.length;
  }
  while (turns.length > 0 && turns[0]!.role !== "user") turns.shift();
  return turns;
}
