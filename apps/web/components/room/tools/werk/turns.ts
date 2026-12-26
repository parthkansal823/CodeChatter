/** A conversation with Werk, as it's drawn: each turn's task, what Werk said and did in order, and how it ended. */
import { WERK_LIMITS, type WerkEvent, type WerkFile, type WerkInput, type WerkMode } from "@codechatter/contracts";

export type WerkStep = { kind: "step"; id: string; title: string; state: "working" | "ok" | "failed"; problem?: string; actions: Extract<WerkEvent, { type: "step-done" }>["actions"]; files: WerkFile[] };
export type WerkPart = { kind: "text"; text: string } | WerkStep;
export type WerkTurn = {
  id: string;
  task: string;
  mode: WerkMode;
  state: "working" | "done" | "stopped" | "failed";
  parts: WerkPart[];
  answer: string;
  problem?: string;
  ms: number;
};

export const newTurn = (id: string, task: string, mode: WerkMode): WerkTurn => ({ id, task, mode, state: "working", parts: [], answer: "", ms: 0 });

/** Nothing is left spinning once a turn has ended. */
const settled = (parts: WerkPart[]): WerkPart[] => parts.map((part) => (part.kind === "step" && part.state === "working" ? { ...part, state: "failed", problem: "It was stopped." } : part));

export function applyEvent(turn: WerkTurn, event: WerkEvent): WerkTurn {
  switch (event.type) {
    case "text": {
      const last = turn.parts.at(-1);
      return { ...turn, parts: last?.kind === "text" ? [...turn.parts.slice(0, -1), { kind: "text", text: last.text + event.text }] : [...turn.parts, { kind: "text", text: event.text }] };
    }
    case "step":
      return { ...turn, parts: [...turn.parts, { kind: "step", id: event.id, title: event.title, state: "working", actions: [], files: [] }] };
    case "step-done": {
      const step: WerkStep = { kind: "step", id: event.id, title: event.title, state: event.ok ? "ok" : "failed", ...(event.problem && { problem: event.problem }), actions: event.actions, files: event.files };
      const at = turn.parts.findIndex((part) => part.kind === "step" && part.id === event.id);
      if (at === -1) return { ...turn, parts: [...turn.parts, step] };
      const before = turn.parts[at] as WerkStep;
      // A failed step's summary is its reason: the title it started with says more.
      return { ...turn, parts: turn.parts.with(at, { ...step, title: event.ok ? step.title || before.title : before.title }) };
    }
    case "done": {
      // The answer is also the last thing it said, and it's shown once, as the answer.
      const last = turn.parts.at(-1);
      const said = last?.kind === "text" && last.text.trim() === event.answer.trim();
      return { ...turn, state: "done", parts: settled(said ? turn.parts.slice(0, -1) : turn.parts), answer: event.answer, ms: event.ms };
    }
    case "error":
      return { ...turn, state: "failed", parts: settled(turn.parts), problem: event.message };
    case "beat":
      return turn;
  }
}

export const stopTurn = (turn: WerkTurn): WerkTurn => ({ ...turn, state: "stopped", parts: settled(turn.parts) });

/** Every file the turn changed, once, in the order it got to them. */
export function filesChanged(turn: WerkTurn): string[] {
  return [...new Set(turn.parts.flatMap((part) => (part.kind === "step" ? part.files.map((file) => file.path) : [])))];
}

/** What a new run is told of the ones before it: the last few that got an answer. */
export function earlierOf(turns: readonly WerkTurn[]): WerkInput["earlier"] {
  return turns
    .filter((turn) => turn.state === "done" && turn.answer)
    .slice(-WERK_LIMITS.turns)
    .map((turn) => ({ task: turn.task, answer: turn.answer.slice(0, WERK_LIMITS.answerChars) }));
}
