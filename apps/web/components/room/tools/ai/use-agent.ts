"use client";

import { AGENT_LEVELS, parseAgentReply, type AgentAction, type AgentLevel } from "@codechatter/contracts";
import { createFileAtPath, findByPath, textOf, trash } from "@codechatter/workspace-model";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { checkpointBeforeAi } from "@/components/room/history/checkpoints";
import { usePeers } from "@/components/room/hooks";
import { useRoom } from "@/components/room/room-context";
import { useRun } from "@/components/room/run-context";

import { filesInPlay, hostsTheyKnow, nextStep, outOfDate, PAUSED, taskAnswers, TOKEN_LIMITS, tokensUsed, USUAL_TOKEN_LIMIT, warningFor, whatItDid, whyPause, type Surroundings } from "./agent-auto";
import { isDecided, readStep, resultsMessage, runStep, testStep, type ActionStep } from "./agent-runner";
import { AI_ORIGIN, appliedToast, applyAiText, canUndoAi, fingerprint, matchTrailingNewline, undoAi } from "./ai-edit";
import { useAiRequests } from "./ai-requests";
import type { ChatEntry, StepState } from "./history";
import { withSecrets } from "./hidden-secrets";
import type { Review } from "./review-dialog";
import { steeredIn, useSteered } from "./steered";
import type { useAiChat } from "./use-ai-chat";

/** What an answer proposes, in the order it gave. */
export const stepsOf = (entry: ChatEntry): ActionStep[] =>
  parseAgentReply(entry.content).flatMap((segment) => (segment.type === "action" ? [{ index: segment.index, action: segment.action, complete: segment.complete, ...(segment.quoted && { quoted: true as const }) }] : []));

export const stepTitle = ({ kind, path }: AgentAction): string =>
  ({ edit: `Edit ${path}`, create: `Create ${path}`, read: `Read ${path}`, run: `Run ${path}`, test: `Run the saved tests for ${path}` })[kind];

// Each tab keeps its own choice, and a new tab starts by asking.
const levelKey = (roomId: string) => `cc-ai-agent:${roomId}`;
function keptLevel(roomId: string): AgentLevel {
  try {
    return AGENT_LEVELS.find((level) => level === sessionStorage.getItem(levelKey(roomId))) ?? "ask";
  } catch {
    return "ask";
  }
}

/** What a task may cost is somebody's choice for every room. */
const LIMIT_KEY = "cc-ai-agent-tokens";
function keptLimit(): number {
  try {
    const kept = localStorage.getItem(LIMIT_KEY);
    return TOKEN_LIMITS.find((limit) => String(limit) === kept) ?? USUAL_TOKEN_LIMIT;
  } catch {
    return USUAL_TOKEN_LIMIT;
  }
}

// What each change it made by itself replaced, to look back at. Only as long as the page: History has the files after that.
type Change = { path: string; before: string; after: string };
const changes = new Map<string, Change>();
const changeKey = (entryId: string, index: number) => `${entryId}:${index}`;

export type AgentStatus =
  | { kind: "working" | "waiting" | "finished"; text: string }
  /** It stopped, and goes on when the person says so. */
  | { kind: "paused"; text: string };

type Input = {
  chat: ReturnType<typeof useAiChat>;
  /** Send its steps' results back to it, with these files as they are now. */
  send: (results: string, entries: ChatEntry[], paths: string[]) => void;
  setReview: (review: Review | null) => void;
  /** Whether the panel can be seen: it can be behind another one while the agent works. */
  visible: () => boolean;
};

/**
 * The room's agent: carries out the steps of its answers, each when the person approves it or by
 * itself where they let it, and sends what happened back so it can go on (agent-auto.ts decides).
 */
export function useAgent({ chat, send, setReview, visible }: Input) {
  const { doc, room, me, can, provider } = useRoom();
  const run = useRun();
  const peers = usePeers();
  const { left } = useSteered(room.id);
  const [chosen, setChosen] = useState<AgentLevel>(() => keptLevel(room.id));
  const [tokenLimit, setTokenLimit] = useState(keptLimit);
  const mayChangeFiles = room.policy.aiEdits;
  const level: AgentLevel = chosen === "edits" && !mayChangeFiles ? "safe" : chosen;
  // It works by itself from when the person asks something until they stop it. A page that loads again waits for them.
  const [going, setGoing] = useState(false);
  const [finishedSteps, setFinishedSteps] = useState(0);
  const underWay = useRef(false);

  const last = chat.entries.at(-1);
  const current = last?.role === "assistant" && last.mode === "agent" ? last : null;
  const steps = current?.status === "done" ? stepsOf(current) : [];
  const states = current?.steps ?? {};

  const fileAt = (path: string) => {
    const node = findByPath(doc, path);
    return node?.kind === "file" ? node : null;
  };
  const textAt = (path: string) => {
    const file = fileAt(path);
    return file ? textOf(doc, file.id)?.toString() : undefined;
  };
  /** The version of a file the AI last had in front of it in this task, its own changes included. */
  const asSeen = (entries: ChatEntry[], path: string) => {
    const seen = taskAnswers(entries).findLast((entry) => entry.seen?.[path])?.seen?.[path];
    return seen !== undefined && seen === fingerprint(textAt(path) ?? "");
  };
  const blocked = (action: AgentAction): string | null => {
    if ((action.kind === "edit" || action.kind === "create") && !can("files.edit")) return "You can view this room but not edit files.";
    if ((action.kind === "run" || action.kind === "test") && !can("code.run")) return "You can't run code in this room.";
    return null;
  };
  const surroundings: Surroundings = {
    level,
    text: textAt,
    asSeen: (path) => asSeen(chat.entries, path),
    openBy: (path) => {
      const id = fileAt(path)?.id;
      return id ? peers.filter((peer) => peer.activeFileId === id).map((peer) => peer.user.name) : [];
    },
    blocked,
    steered: steeredIn(chat.entries, left),
    known: hostsTheyKnow(chat.entries, stepsOf),
  };
  const warn = (step: Pick<ActionStep, "action" | "quoted">) => warningFor(step, surroundings);

  // Steps finish long after the render that started them: they read the newest state here.
  const newest = useRef({ entries: chat.entries, busy: chat.busy, going, run, send, tokenLimit });
  useEffect(() => {
    newest.current = { entries: chat.entries, busy: chat.busy, going, run, send, tokenLimit };
  });

  /** A step has a result. When every step of its answer has one, and something happened, the AI is told and carries on. */
  const decide = (entryId: string, index: number, state: StepState) => {
    const now = newest.current;
    const entry = now.entries.find((e) => e.id === entryId);
    if (!entry) return;
    const after = { ...entry, steps: { ...entry.steps, [index]: state } };
    const entries = now.entries.map((e) => (e.id === entryId ? after : e));
    const all = stepsOf(entry);
    const ready = entry.status === "done" && !entry.followedUp && all.every((step) => isDecided(after.steps[step.index])) && all.some((step) => after.steps[step.index]?.state !== "skipped");
    // What a person decided always goes on. By itself, it goes on until it's stopped or going round in circles, or they've moved on to something else.
    const onward = ready && !now.busy && (!state.auto || (now.going && now.entries.at(-1)?.id === entryId && !whyPause(entries, stepsOf, now.tokenLimit)));
    chat.patchEntry(entryId, (e) => ({ steps: { ...e.steps, [index]: state }, ...(onward && { followedUp: true }) }));
    if (!state.auto && level !== "ask" && isDecided(state)) setGoing(true);
    if (onward) now.send(resultsMessage(all, after.steps), entries, filesInPlay(taskAnswers(entries), stepsOf));
  };

  /** Write a change into the room's file. */
  const change = async (entryId: string, index: number, action: Extract<AgentAction, { content: string }>, auto: boolean): Promise<StepState> => {
    // History can put the files back as they were before the AI changed them.
    await checkpointBeforeAi(provider, room.id, auto ? "Before the AI changed files by itself" : `Before the AI changed ${action.path}`);
    const file = fileAt(action.path);
    if (action.kind === "edit" && !file) return { state: "failed", note: `${action.path} doesn't exist, so it can't be edited` };
    // Someone may have typed in it since it was looked at.
    if (auto && file && !asSeen(newest.current.entries, action.path)) return outOfDate(action.path);
    const before = file ? (textOf(doc, file.id)?.toString() ?? "") : "";
    const mended = await withSecrets(room.id, action.path, before, matchTrailingNewline(before, action.content));
    if (mended.problem !== undefined) return { state: "failed", note: `${action.path}: ${mended.problem}` };
    const after = mended.text;
    if ((textAt(action.path) ?? "") !== before) return outOfDate(action.path);
    let id = file?.id;
    if (id) {
      if (!applyAiText(doc, id, after)) return { state: "failed", note: `${action.path} was deleted before the change could apply` };
    } else {
      doc.transact(() => {
        id = createFileAtPath(doc, action.path, after, me.user.id);
      }, AI_ORIGIN);
    }
    const fileId = id!;
    chat.patchEntry(entryId, (entry) => ({ seen: { ...entry.seen, [action.path]: fingerprint(after) } }));
    if (auto) changes.set(changeKey(entryId, index), { path: action.path, before, after });
    else appliedToast(`${file ? "Edited" : "Created"} ${action.path}`, () => (file ? undoAi(doc, fileId) : (trash(doc, fileId), true)));
    return { state: "done", note: `${file ? "Edited" : "Created"} ${action.path}`, fileId, ...(!file && { created: true }) };
  };

  /** Carry out a step that's been approved, or that it may take by itself. */
  const perform = async (entryId: string, { action, index }: ActionStep, auto: boolean) => {
    const by = auto ? { auto: true as const } : {};
    const settle = (state: StepState) => decide(entryId, index, { ...state, ...by });
    if (action.kind === "read") return settle(readStep(doc, action.path));
    if (action.kind === "edit" || action.kind === "create") return settle(await change(entryId, index, action, auto));
    settle({ state: "running" });
    settle(action.kind === "run" ? await runStep(newest.current.run, action.path, { stopIt: auto }) : await testStep(doc, room.id, action.path));
  };

  /** The person said yes to a step. A change is shown first. */
  const approve = async (entryId: string, step: ActionStep) => {
    const { action, index } = step;
    if (action.kind !== "edit" && action.kind !== "create") return void perform(entryId, step, false);
    const file = fileAt(action.path);
    if (action.kind === "edit" && !file) return decide(entryId, index, { state: "failed", note: `${action.path} doesn't exist, so it can't be edited` });
    const before = textAt(action.path) ?? "";
    const mended = await withSecrets(room.id, action.path, before, matchTrailingNewline(before, action.content));
    if (mended.problem !== undefined) return decide(entryId, index, { state: "failed", note: `${action.path}: ${mended.problem}` });
    const warning = warn(step);
    setReview({
      title: file ? `${action.kind === "edit" ? "Edit" : "Replace"} ${action.path}?` : `Create ${action.path}?`,
      description: `${warning ? `${warning.replace(/[^.”]$/, "$&.")} ` : ""}${file ? "The AI proposes this change. Everyone in the room will see it." : "The AI proposes a new file. Everyone in the room will see it."}`,
      path: action.path,
      before,
      after: mended.text,
      acceptLabel: file ? "Apply edit" : "Create file",
      onAccept: () => void perform(entryId, step, false),
      onReject: () => decide(entryId, index, { state: "skipped", note: "You rejected this change." }),
    });
  };

  const canUndo = (state: StepState | undefined): boolean => Boolean(state?.fileId) && Boolean(state!.created || canUndoAi(doc, state!.fileId!));
  const undo = (entryId: string, index: number) => {
    const state = newest.current.entries.find((entry) => entry.id === entryId)?.steps?.[index];
    if (!state?.fileId) return;
    if (state.created) trash(doc, state.fileId);
    else undoAi(doc, state.fileId);
    chat.patchEntry(entryId, (entry) => ({ steps: { ...entry.steps, [index]: { ...state, note: `${state.note} (then undone by the person)`, fileId: undefined, created: undefined } } }));
  };

  // The next step it may take, if any. It re-runs as answers arrive, steps finish and people open files.
  const next = current && !current.followedUp ? nextStep(steps, states, surroundings) : null;
  const waitsForRun = next?.kind === "do" && next.step.action.kind === "run" && run.running;
  useEffect(() => {
    if (!going || level === "ask" || chat.busy || underWay.current || !current || !next || next.kind === "wait" || waitsForRun) return;
    underWay.current = true;
    const entryId = current.id;
    const take = async () => {
      await Promise.resolve();
      if (next.kind === "do") return perform(entryId, next.step, true);
      decide(entryId, next.step.index, next.kind === "pass" ? { state: "skipped", note: next.note, auto: true } : outOfDate(next.step.action.path));
    };
    void take().finally(() => {
      underWay.current = false;
      setFinishedSteps((n) => n + 1);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `next` and `perform` are new in every render; what changes them is listed
  }, [going, level, chat.busy, chat.entries, peers, waitsForRun, finishedSteps]);

  const running = steps.find((step) => states[step.index]?.state === "running");
  const decided = steps.length > 0 && steps.every((step) => isDecided(states[step.index]));
  const unsent = decided && !current?.followedUp && steps.some((step) => states[step.index]?.state !== "skipped");
  const answers = taskAnswers(chat.entries);
  const did = whatItDid(answers, stepsOf);

  const statusNow = (): AgentStatus | null => {
    if (!current || level === "ask") return null;
    if (chat.busy) return going ? { kind: "working", text: answers.length > 1 ? `Working by itself, answer ${answers.length}` : "Working by itself" } : null;
    if (running && going) return { kind: "working", text: `${running.action.kind === "run" ? "Running" : "Testing"} ${running.action.path}` };
    if (unsent) return { kind: "paused", text: PAUSED[whyPause(chat.entries, stepsOf, tokenLimit)!] ?? "Stopped." };
    if (next?.kind === "wait") return going ? { kind: "waiting", text: `Waiting for you: ${stepTitle(next.step.action)}. ${next.why}`.trim() } : null;
    if (next) return going ? { kind: "working", text: waitsForRun ? "Waiting for the run that's on" : "Working by itself" } : { kind: "paused", text: "Stopped." };
    if (steps.length === 0 && current.status === "done" && did.alone && did.files.length > 0) return { kind: "finished", text: `Changed ${listed(did.files)} by itself.` };
    return null;
  };
  const status = statusNow();

  // It keeps its panel alive while it works, and says when it's done or needs someone who's looking at something else.
  const kind = status?.kind ?? null;
  const text = status?.text ?? "";
  const working = chat.busy || kind === "working";
  const before = useRef(kind);
  useEffect(() => {
    const was = before.current;
    before.current = kind;
    if (was === "working" && kind !== null && kind !== "working" && !visible()) {
      toast(kind === "finished" ? "The AI finished its task" : "The AI needs you", { description: text, duration: 15_000, action: { label: "Open", onClick: () => useAiRequests.getState().show() } });
    }
    useAiRequests.getState().setWorking(working);
  }, [kind, text, working, visible]);
  useEffect(() => () => useAiRequests.getState().setWorking(false), []);
  // The others see it too, as files change and code runs without anyone typing.
  const byItself = kind === "working";
  useEffect(() => {
    provider.setAwarenessField("agent", byItself);
    return () => provider.setAwarenessField("agent", false);
  }, [provider, byItself]);

  const undoable = answers.flatMap((entry) => stepsOf(entry).flatMap(({ index }) => (entry.steps?.[index]?.fileId ? [{ entryId: entry.id, index, state: entry.steps[index]! }] : [])));

  return {
    level,
    mayChangeFiles,
    status,
    /** Why the step it's at waits for the person, to say on its card. */
    waiting: next?.kind === "wait" && level !== "ask" && next.why ? { entryId: current!.id, index: next.step.index, why: next.why } : null,
    setLevel: (value: AgentLevel) => {
      setChosen(value);
      setGoing(value !== "ask");
      try {
        sessionStorage.setItem(levelKey(room.id), value);
      } catch {
        // Storage blocked: the choice lasts as long as the panel.
      }
    },
    tokenLimit,
    setTokenLimit: (limit: number) => {
      setTokenLimit(limit);
      try {
        localStorage.setItem(LIMIT_KEY, String(limit));
      } catch {
        // Storage blocked: the choice lasts as long as the panel.
      }
    },
    /** What the task in hand has used. */
    used: tokensUsed(answers),
    /** The person asked for something. */
    begin: () => setGoing(level !== "ask"),
    stop: () => {
      setGoing(false);
      chat.stop();
      if (running?.action.kind === "run" && states[running.index]?.auto && run.mine && run.running) void run.stop();
    },
    carryOn: () => {
      if (!current) return;
      setGoing(true);
      chat.patchEntry(current.id, { carriedOn: true, ...(unsent && { followedUp: true }) });
      if (unsent) send(resultsMessage(steps, states), chat.entries, filesInPlay(answers, stepsOf));
    },
    skip: (entryId: string, index: number) => decide(entryId, index, { state: "skipped" }),
    approve,
    blocked,
    /** What to know about a step before saying yes to it. */
    warn,
    undo,
    canUndo,
    /** Everything it changed in this task, put back at once; null when it can't be from here (the page loaded again since). */
    undoAll:
      did.alone && undoable.length > 0 && undoable.every(({ state }) => canUndo(state))
        ? () => {
            for (const { entryId, index } of undoable.toReversed()) undo(entryId, index);
            toast.success(`Put back ${listed(did.files)}`);
          }
        : null,
    /** Look at a change it made by itself. */
    seeChange: (entryId: string, index: number): (() => void) | null => {
      const change = changes.get(changeKey(entryId, index));
      if (!change) return null;
      return () =>
        setReview({
          title: `What the AI did to ${change.path}`,
          description: "It's in the file already, for everyone in the room.",
          ...change,
          acceptLabel: "Keep it",
          undoLabel: "Undo it",
          onAccept: () => {},
          onReject: () => undo(entryId, index),
        });
    },
  };
}

export type Agent = ReturnType<typeof useAgent>;

const listed = (names: string[]): string => (names.length > 3 ? `${names.length} files` : names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : (names[0] ?? ""));
