/**
 * One flow: its chart, with what ran lit up, and beside it the step being changed, the step picker, or the runs. Editing it is n8n's: a + on every arrow and
 * wherever nothing comes next, a right-click menu and keys on a focused box (copy, cut, paste, duplicate, turn off, rename, add, remove, move between boxes),
 * undo and redo of one's own changes, and Ctrl+Enter to run. The flow is the room's file, so everyone edits it together.
 */
"use client";

import { CALLED_FLOW_EVENT, ROOM_EVENT_CARRIER, roomEventOf, SCHEDULE_PIECE, type AutomationInput, type AutomationLive, type AutomationManifest, type AutomationRun, type AutomationRunSummary } from "@codechatter/contracts";
import { setFileText, textOf, type TreeNode } from "@codechatter/workspace-model";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Code2, Copy, GitBranch, Loader2, Play, Puzzle, Redo2, Repeat, RotateCcw, Rows3, Scissors, Square, Trash2, Undo2, X, Zap } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { toast } from "sonner";
import * as Y from "yjs";

import { Flowchart, type FlowchartEdge, type FlowchartMenuItem, type FlowchartNode } from "@/components/flowchart/flowchart";
import { useKeyCommands, type KeyCommand } from "@/components/room/editor/shortcuts";
import { useRoom } from "@/components/room/room-context";
import { useYVersion } from "@/components/room/tools/api-studio/connection";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { ApiError } from "@/lib/api";
import { cn } from "@/lib/utils";

import { copyStep, stepsToPaste } from "./clipboard";
import { addStep, addSticky, allSteps, changeSticky, chosenSteps, copyOfSteps, pasteSteps, removeSteps, removeSticky, stickiesOf, toggleSteps, newBuiltinStep, chartOfFlow, copyOfStep, duplicateStep, findStep, newCodeStep, newLoopStep, newPieceStep, newRouterStep, newStepName, newRoomEventTrigger, newTrigger, parseFlow, pasteStep, removeStep, replaceStep, resultsOf, toggleStep, type ChartEdge, type Flow, type FlowStep, type Glyph, type Place } from "./model";
import { ErrorFlowField } from "./error-flow-field";
import { CallersSetting } from "./callers-setting";
import { FlowSettings } from "./flow-settings";
import { GLYPHS } from "./glyphs";
import { FlowTags } from "./flow-tags";
import { RunNotes } from "./run-notes";
import { StepPanel } from "./step-panel";
import { StepPicker, type Picked } from "./step-picker";

const failure = (error: unknown) => (error instanceof ApiError ? error.message : "Couldn't reach the server. Try again.");
const when = (at: number | null | undefined) => (at ? new Date(at).toLocaleString([], { dateStyle: "short", timeStyle: "medium" }) : "–");
const STATUS_WORDS: Record<string, string> = { SUCCEEDED: "Finished", FAILED: "Failed", STOPPED: "Stopped", TIMEOUT: "Took too long", RUNNING: "Running", PAUSED: "Waiting" };
/** What a waiting run waits for, in a few words. */
const waitingFor = (run: AutomationRunSummary) => (run.waitpoint?.type === "DELAY" && run.waitpoint.resumeAt ? `until ${new Date(run.waitpoint.resumeAt).toLocaleString()}` : run.waitpoint?.type === "WEBHOOK" ? "for a call to its address" : "");
const MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
const MOD = MAC ? "⌘" : "Ctrl+";
const typing = (target: EventTarget | null) => target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));

type Picking = { mode: "add"; place: Place } | { mode: "replace"; name: string } | { mode: "trigger" };

function stateVectorOf(doc: Y.Doc): string {
  let binary = "";
  for (const byte of Y.encodeStateVector(doc)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

const UNFINISHED = new Set(["FAILED", "TIMEOUT", "STOPPED"]);
type RunExtra = Partial<Pick<Extract<AutomationInput, { op: "run" }>, "mode" | "step" | "sampleData" | "retryOf">>;

function RunsList({ runs, shownId, onShow, titleOf }: { runs: AutomationRunSummary[]; shownId: string | null; onShow: (id: string) => void; titleOf: (name: string) => string }) {
  if (!runs.length) return <p className="text-muted-foreground">No runs yet.</p>;
  return (
    <ul aria-label="Runs of this flow" className="grid gap-0.5">
      {runs.map((run) => (
        <li key={run.id}>
          <button type="button" aria-current={shownId === run.id ? "true" : undefined} className={cn("flex min-h-6 w-full flex-wrap items-center gap-x-2 rounded-sm px-1 text-left hover:bg-accent", shownId === run.id && "bg-accent", run.status !== "SUCCEEDED" && run.status !== "PAUSED" && "font-medium text-destructive", run.status === "PAUSED" && "font-medium")} onClick={() => onShow(run.id)}>
            <span>
              {STATUS_WORDS[run.status] ?? run.status}
              {run.status === "PAUSED" && waitingFor(run) ? ` ${waitingFor(run)}` : ""}
              {run.mode === "resume" ? " · waited" : ""}
              {run.mode === "step" && run.step ? ` · one step: ${titleOf(run.step)}` : run.mode === "from" && run.step ? ` · from ${titleOf(run.step)}` : run.mode === "retry" ? " · carried on" : ""}
            </span>
            <span className={cn(run.status === "SUCCEEDED" && "text-muted-foreground")}>
              {when(run.startedAt)}
              {run.durationMs !== undefined ? ` · ${(run.durationMs / 1000).toFixed(1)} s` : ""}
              {run.by ? ` · ${run.by}` : ""}
              {run.errorRun ? " · its error flow ran" : run.errorProblem ? ` · its error flow didn't: ${run.errorProblem}` : ""}
              {run.data && Object.keys(run.data).length > 0 ? ` · ${Object.entries(run.data).map(([key, value]) => `${key}: ${value}`).join(", ")}` : ""}
              {run.annotation?.vote ? ` · ${run.annotation.vote === "good" ? "good" : "bad"} run` : ""}
              {run.annotation?.tags?.length ? ` · ${run.annotation.tags.join(", ")}` : ""}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Where a + on an arrow puts a step, in words. */
function addLabelOf(edge: ChartEdge, flow: Flow): string {
  const name = (stepName: string) => findStep(flow, stepName)?.displayName || stepName;
  const place = edge.place!;
  if ("inBranch" in place) return `Add a step at the start of the ${edge.label ?? "branch"} branch of ${name(place.inBranch)}`;
  if ("insideLoop" in place) return `Add a step at the start of ${name(place.insideLoop)}`;
  return `Add a step after ${name(place.after)}`;
}

/** Registers what an open flow adds to the command palette, while it's shown (a flow that won't parse adds nothing). */
function PaletteCommands({ source, commands }: { source: string; commands: KeyCommand[] }) {
  useKeyCommands(source, commands);
  return null;
}

export function FlowFileView({ node, pieces, live, ask, version, initialRun = null }: { node: TreeNode; pieces: AutomationManifest["pieces"]; live: AutomationLive | undefined; ask: <T>(input: AutomationInput) => Promise<T>; version: string; /** A run to show first, chosen in Every run. */ initialRun?: string | null }) {
  const { room, doc, can } = useRoom();
  const queryClient = useQueryClient();
  const text = textOf(doc, node.id);
  useYVersion(text);
  const parsed = parseFlow(text?.toString() ?? "");
  const canEdit = can("files.edit");
  const canRun = can("code.run");
  const [selected, setSelected] = useState<string | null>(null);
  // Steps chosen together (Shift-click, Ctrl+A): two or more, with the trigger and steps inside another chosen one left out.
  const [chosen, setChosen] = useState<string[]>([]);
  const [picking, setPicking] = useState<Picking | null>(null);
  const [shownRun, setShownRun] = useState<string | null>(initialRun);
  const [payload, setPayload] = useState("{\n  \n}");
  const [problem, setProblem] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const [history, setHistory] = useState({ undo: false, redo: false });
  const undoer = useRef<Y.UndoManager | null>(null);
  const chartArea = useRef<HTMLDivElement>(null);
  const payloadHelp = useId();

  // Undo and redo take back one's own changes to this flow, not someone else's.
  useEffect(() => {
    if (!text) return;
    const manager = new Y.UndoManager(text, { captureTimeout: 600 });
    undoer.current = manager;
    const update = () => setHistory({ undo: manager.undoStack.length > 0, redo: manager.redoStack.length > 0 });
    manager.on("stack-item-added", update);
    manager.on("stack-item-popped", update);
    manager.on("stack-cleared", update);
    return () => {
      manager.destroy();
      undoer.current = null;
    };
  }, [text]);

  const runs = useQuery({ queryKey: ["automations", room.id, "runs", node.path, version], queryFn: () => ask<{ runs: AutomationRunSummary[] }>({ op: "runs", path: node.path }), staleTime: 0, retry: false });
  const latest = runs.data?.runs[0]?.id ?? null;
  const showId = shownRun ?? latest;
  const runDetails = useQuery({ queryKey: ["automations", room.id, "run", showId], queryFn: () => ask<AutomationRun>({ op: "run-details", id: showId! }), enabled: Boolean(showId), staleTime: Number.POSITIVE_INFINITY, retry: false });
  const runningHere = live?.state === "running" && live.path === node.path;
  const steps = runningHere ? live.steps : runDetails.data?.steps;
  // A run of one step lights up only that step: the rest is the data it was tried with.
  const oneStep = runningHere ? (live.mode === "step" ? (live.step ?? null) : null) : runDetails.data?.mode === "step" ? (runDetails.data.step ?? null) : null;
  const chartSteps = oneStep && steps ? (steps[oneStep] ? { [oneStep]: steps[oneStep]! } : {}) : steps;
  const results = resultsOf(chartSteps);

  if ("error" in parsed) {
    return (
      <p role="alert" className="max-w-prose p-3 text-xs text-destructive">
        {parsed.error}
      </p>
    );
  }
  const flow = parsed.flow;
  /** A flow on Activepieces' schedule piece gets what that piece gives, not a webhook's body. */
  const onSchedule = (flow.trigger.settings as { pieceName?: string }).pieceName === SCHEDULE_PIECE;
  /** And one on a room event, what happened, as it is. */
  const onRoomEvent = roomEventOf(flow.trigger.settings) !== null;
  const save = (next: Flow) => setFileText(doc, node.id, `${JSON.stringify(next, null, 2)}\n`);
  const chart = chartOfFlow(flow, chartSteps, pieces, { adds: canEdit });
  const isAdd = new Set(chart.items.filter((item) => item.shape === "add").map((item) => item.id));
  // An arrow into a + needs no + of its own when both put a step in the same place; from the end of a branch they don't, so it keeps one.
  const addPlaces = new Map(chart.items.filter((item) => item.shape === "add").map((item) => [item.id, JSON.stringify(item.place)]));
  const redundant = (edge: ChartEdge) => addPlaces.get(edge.to) === JSON.stringify(edge.place);
  const nodes = chart.items.map((item): FlowchartNode => ({ ...item, icon: item.shape === "add" ? undefined : GLYPHS[item.glyph] }));
  const edges = chart.edges.map(
    (edge): FlowchartEdge => ({
      from: edge.from,
      to: edge.to,
      ...(edge.label ? { label: edge.label } : {}),
      ...(canEdit && edge.place && !redundant(edge) ? { onAdd: () => setPicking({ mode: "add", place: edge.place! }), addLabel: addLabelOf(edge, flow) } : {}),
    }),
  );
  const step = selected ? findStep(flow, selected) : null;
  const many = chosenSteps(flow, chosen);
  const choosing = many.length >= 2;
  const shown = runDetails.data;
  // What "Run from here" starts from: the run shown, if it's a finished run of the whole flow with its trigger's data.
  const startsFrom = shown && shown.finishedAt && shown.mode !== "step" && shown.status !== "PAUSED" && Object.hasOwn(shown.steps ?? {}, flow.trigger.name) ? shown : null;
  const triggerPinned = Object.hasOwn(flow.pinned ?? {}, flow.trigger.name);
  const stickies = stickiesOf(flow);
  const titleOf = (name: string) => findStep(flow, name)?.displayName || name;
  const isTrigger = (name: string) => name === flow.trigger.name;

  const focusBox = (name: string) => requestAnimationFrame(() => chartArea.current?.querySelector<HTMLElement>(`[data-chart-id="${CSS.escape(name)}"]`)?.focus());
  const run = async (extra: RunExtra = {}) => {
    if (!canRun || runningHere) return;
    setProblem(null);
    let body: unknown = {};
    if (payload.trim()) {
      try {
        body = JSON.parse(payload);
      } catch {
        setProblem("What to send isn't valid JSON.");
        return;
      }
    }
    setStarting(true);
    try {
      const started = await ask<{ id: string }>({ op: "run", path: node.path, payload: body, stateVector: stateVectorOf(doc), ...extra });
      setShownRun(started.id);
      queryClient.setQueryData(["automations", room.id, "status"], { state: "running", id: started.id, path: node.path, steps: {}, queued: 0 } satisfies AutomationLive);
      void queryClient.invalidateQueries({ queryKey: ["automations", room.id, "status"] });
    } catch (error) {
      setProblem(failure(error));
    } finally {
      setStarting(false);
    }
  };
  /** One step on its own: every other step stands in with what it gave on the run shown, and the trigger with what's to be sent when it hasn't run. */
  const runStep = (name: string) => {
    let body: unknown = {};
    try {
      body = payload.trim() ? JSON.parse(payload) : {};
    } catch {
      setProblem("What to send isn't valid JSON.");
      return;
    }
    const sample: Record<string, unknown> = Object.fromEntries(Object.entries(steps ?? {}).map(([key, result]) => [key, result.output]));
    if (!Object.hasOwn(sample, flow.trigger.name)) sample[flow.trigger.name] = onSchedule || onRoomEvent ? body : { body, headers: {}, queryParams: {} };
    void run({ mode: "step", step: name, sampleData: sample });
  };
  /** A run waiting for a time, carried on now rather than then. */
  const carryOn = async (id: string) => {
    setProblem(null);
    try {
      await ask({ op: "resume", id });
      setAnnouncement("Carrying on.");
      void queryClient.invalidateQueries({ queryKey: ["automations", room.id, "status"] });
    } catch (error) {
      setProblem(error instanceof ApiError ? error.message : "Couldn't carry it on. Try again.");
    }
  };
  const stop = async () => {
    try {
      await ask({ op: "stop" });
    } catch (error) {
      setProblem(failure(error));
    }
  };

  // ---- What the menu and the keys do ----
  const remove = (name: string) => {
    if (isTrigger(name)) return;
    const before = chart.edges.find((edge) => edge.to === name && !isAdd.has(edge.from))?.from ?? flow.trigger.name;
    save(removeStep(flow, name));
    if (selected === name) setSelected(null);
    setAnnouncement(`Removed ${titleOf(name)}.`);
    focusBox(before);
  };
  const copy = (name: string) => {
    const step = copyOfStep(flow, name);
    if (!step) return false;
    copyStep(step);
    setAnnouncement(`Copied ${titleOf(name)}.`);
    return true;
  };
  const cut = (name: string) => {
    if (copy(name)) remove(name);
  };
  const paste = async (place: Place) => {
    const steps = await stepsToPaste();
    if (!steps.length) {
      toast("Nothing to paste: copy a step first.");
      return;
    }
    // Several go in one after another, in the order they were in.
    const pasted = pasteSteps(flow, place, steps);
    save(pasted.flow);
    const last = pasted.names.at(-1)!;
    if (pasted.names.length > 1) {
      setSelected(null);
      setChosen(pasted.names);
      setAnnouncement(`Pasted ${pasted.names.length} steps.`);
    } else {
      setChosen([]);
      setSelected(last);
      setAnnouncement(`Pasted ${steps[0]!.displayName || last}.`);
    }
    focusBox(last);
  };
  // ---- Several steps chosen together ----
  const choose = (name: string) => {
    if (isTrigger(name)) return;
    const base = chosen.length ? chosen : selected && !isTrigger(selected) ? [selected] : [];
    const next = base.includes(name) ? base.filter((each) => each !== name) : [...base, name];
    setPicking(null);
    if (next.length >= 2) {
      setChosen(next);
      setSelected(null);
      setAnnouncement(`${next.length} steps chosen.`);
    } else {
      setChosen([]);
      setSelected(next[0] ?? null);
    }
  };
  const chooseAll = () => {
    const every = allSteps(flow.trigger).map((each) => each.name).filter((name) => !isTrigger(name));
    if (every.length < 2) return;
    setPicking(null);
    setSelected(null);
    setChosen(every);
    setAnnouncement(`All ${chosenSteps(flow, every).length} steps chosen.`);
  };
  const removeChosen = () => {
    save(removeSteps(flow, many));
    setChosen([]);
    setAnnouncement(`Removed ${many.length} steps.`);
    focusBox(flow.trigger.name);
  };
  const toggleChosen = () => {
    const done = toggleSteps(flow, many);
    save(done.flow);
    setAnnouncement(`${many.length} steps turned ${done.off ? "off" : "on"}.`);
  };
  const copyChosen = () => {
    const steps = copyOfSteps(flow, many);
    if (!steps.length) return false;
    copyStep(steps);
    setAnnouncement(`Copied ${steps.length} steps.`);
    return true;
  };
  const cutChosen = () => {
    if (copyChosen()) removeChosen();
  };
  const duplicate = (name: string) => {
    const made = duplicateStep(flow, name);
    if (!made) return;
    save(made.flow);
    setSelected(made.name);
    setAnnouncement(`Duplicated ${titleOf(name)}.`);
    focusBox(made.name);
  };
  const toggle = (name: string) => {
    const off = !findStep(flow, name)?.skip;
    save(toggleStep(flow, name));
    setAnnouncement(`${titleOf(name)} turned ${off ? "off" : "on"}.`);
  };
  const rename = (name: string) => {
    setPicking(null);
    setSelected(name);
    // The panel shows only the step selected, so its name field is the one.
    requestAnimationFrame(() => {
      const input = document.querySelector<HTMLInputElement>("[data-step-name]");
      input?.focus();
      input?.select();
    });
  };
  const undo = () => {
    undoer.current?.undo();
    setAnnouncement("Undone.");
  };
  const redo = () => {
    undoer.current?.redo();
    setAnnouncement("Done again.");
  };
  /** Moving between boxes: right and left follow the arrows, up and down go between branches. */
  const neighbour = (name: string, key: string): string | null => {
    const real = (id: string) => !isAdd.has(id);
    if (key === "ArrowRight") return chart.edges.find((edge) => edge.from === name && real(edge.to))?.to ?? null;
    if (key === "ArrowLeft") return chart.edges.find((edge) => edge.to === name && real(edge.from))?.from ?? null;
    const parent = chart.edges.find((edge) => edge.to === name)?.from;
    if (!parent) return null;
    const siblings = chart.edges.filter((edge) => edge.from === parent && real(edge.to)).map((edge) => edge.to);
    const at = siblings.indexOf(name);
    return siblings[at + (key === "ArrowDown" ? 1 : -1)] ?? null;
  };
  const onNodeKey = (name: string, event: KeyboardEvent<HTMLButtonElement>) => {
    const mod = event.ctrlKey || event.metaKey;
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    let handled = true;
    // On a box that's chosen with others, the keys are for all of them.
    const together = choosing && many.includes(name);
    if (key === "Escape" && chosen.length) setChosen([]);
    else if (together && mod && key === "c") copyChosen();
    else if (together && canEdit && (key === "Delete" || key === "Backspace") && !mod) removeChosen();
    else if (together && canEdit && mod && key === "x") cutChosen();
    else if (together && canEdit && !mod && key === "d") toggleChosen();
    else if (!mod && key === " " && event.shiftKey && !isTrigger(name)) choose(name);
    else if (["ArrowRight", "ArrowLeft", "ArrowUp", "ArrowDown"].includes(key) && !mod) {
      const to = neighbour(name, key);
      if (to) focusBox(to);
    } else if (mod && key === "Enter") void run();
    else if (mod && key === "c") copy(name);
    else if (!canEdit) handled = false;
    else if ((key === "Delete" || key === "Backspace") && !mod && !isTrigger(name)) remove(name);
    else if (mod && key === "x" && !isTrigger(name)) cut(name);
    else if (mod && key === "v") void paste({ after: name });
    else if (mod && key === "d" && !isTrigger(name)) duplicate(name);
    else if (!mod && key === "d" && !isTrigger(name)) toggle(name);
    else if (key === "F2") rename(name);
    else if (!mod && key === "n") setPicking({ mode: "add", place: { after: name } });
    else handled = false;
    if (handled) {
      event.preventDefault();
      event.stopPropagation();
    }
  };
  const menuFor = (name: string): FlowchartMenuItem[] => {
    const current = findStep(flow, name);
    if (!current) return [];
    const trigger = isTrigger(name);
    // A box chosen with others: what's done to all of them.
    if (choosing && many.includes(name)) {
      const anyOn = many.some((each) => !findStep(flow, each)?.skip);
      return [
        ...(canEdit ? [{ label: anyOn ? `Turn ${many.length} off` : `Turn ${many.length} on`, shortcut: "D", onSelect: toggleChosen }] : []),
        { label: `Copy ${many.length}`, shortcut: `${MOD}C`, onSelect: () => void copyChosen() },
        ...(canEdit ? [{ label: `Cut ${many.length}`, shortcut: `${MOD}X`, onSelect: cutChosen }] : []),
        { label: "Leave out of the choice", onSelect: () => choose(name) },
        { label: "Clear the choice", shortcut: "Esc", onSelect: () => setChosen([]) },
        ...(canEdit ? (["separator", { label: `Remove ${many.length}`, shortcut: "Delete", destructive: true, onSelect: removeChosen }] as FlowchartMenuItem[]) : []),
      ];
    }
    const open: FlowchartMenuItem = { label: "Open", shortcut: "Enter", onSelect: () => setSelected(name) };
    const withOthers: FlowchartMenuItem[] = trigger ? [] : [{ label: "Choose with others", shortcut: "⇧Click", onSelect: () => choose(name) }];
    if (!canEdit) return [open, ...withOthers, { label: "Copy", shortcut: `${MOD}C`, disabled: trigger, onSelect: () => copy(name) }];
    return [
      open,
      ...withOthers,
      { label: "Rename", shortcut: "F2", onSelect: () => rename(name) },
      ...(trigger ? [{ label: "Change the trigger", onSelect: () => setPicking({ mode: "trigger" }) }] : []),
      ...(current.type === "CODE" || current.type === "PIECE" ? [{ label: "Replace", onSelect: () => setPicking({ mode: "replace", name }) }] : []),
      ...(trigger ? [] : [{ label: current.skip ? "Turn on" : "Turn off", shortcut: "D", onSelect: () => toggle(name) }]),
      "separator",
      { label: "Add a step after", shortcut: "N", onSelect: () => setPicking({ mode: "add", place: { after: name } }) },
      ...(trigger ? [] : [{ label: "Duplicate", shortcut: `${MOD}D`, onSelect: () => duplicate(name) }]),
      { label: "Copy", shortcut: `${MOD}C`, disabled: trigger, onSelect: () => copy(name) },
      ...(trigger ? [] : [{ label: "Cut", shortcut: `${MOD}X`, onSelect: () => cut(name) }]),
      { label: "Paste after", shortcut: `${MOD}V`, onSelect: () => void paste({ after: name }) },
      ...(trigger ? [] : (["separator", { label: "Remove", shortcut: "Delete", destructive: true, onSelect: () => remove(name) }] as FlowchartMenuItem[])),
    ];
  };
  const pick = (picked: Picked) => {
    if (!picking) return;
    let made: FlowStep | null = null;
    if (picked.kind === "code") made = newCodeStep(newStepName(flow, "code"));
    else if (picked.kind === "router") made = newRouterStep(newStepName(flow, "router"));
    else if (picked.kind === "loop") made = newLoopStep(newStepName(flow, "loop"));
    else if (picked.kind === "builtin") made = newBuiltinStep(newStepName(flow, picked.name), picked.name);
    else if (picked.kind === "action" && pieces[picked.pieceName]) made = newPieceStep(newStepName(flow, picked.actionName), picked.pieceName, pieces[picked.pieceName]!, picked.actionName);
    else if (picked.kind === "trigger" && pieces[picked.pieceName]) made = newTrigger(picked.pieceName, pieces[picked.pieceName]!, picked.triggerName);
    else if (picked.kind === "room-event" && pieces[ROOM_EVENT_CARRIER.pieceName]) made = newRoomEventTrigger(picked.event, pieces[ROOM_EVENT_CARRIER.pieceName]!);
    if (!made) return;
    if (picking.mode === "add") {
      save(addStep(flow, picking.place, made));
      setSelected(made.name);
      setAnnouncement(`Added ${made.displayName}.`);
    } else {
      const name = picking.mode === "replace" ? picking.name : flow.trigger.name;
      save(replaceStep(flow, name, made));
      setSelected(name);
      setAnnouncement(`Replaced with ${made.displayName}.`);
    }
    setPicking(null);
  };
  // Undo, redo and running from anywhere in the tool but a field, which has its own undo.
  const onToolKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (typing(event.target)) return;
    const mod = event.ctrlKey || event.metaKey;
    if (!mod) return;
    const key = event.key.toLowerCase();
    if (key === "enter") void run();
    else if (key === "a") chooseAll();
    else if (canEdit && key === "z" && !event.shiftKey) undo();
    else if (canEdit && (key === "y" || (key === "z" && event.shiftKey))) redo();
    else return;
    event.preventDefault();
  };

  // In the command palette while this flow is open: running it, adding a step, choosing every step, and going to any step by its name.
  const lastOnMainLine = (() => {
    let current = flow.trigger;
    while (current.nextAction) current = current.nextAction;
    return current.name;
  })();
  const paletteCommands: KeyCommand[] = [
    ...(canRun ? [{ id: "automations.run", label: "Run this automation", group: "Automations", run: () => void run() }] : []),
    ...(canEdit ? [{ id: "automations.add-step", label: "Add a step", group: "Automations", run: () => setPicking({ mode: "add", place: { after: selected && findStep(flow, selected) ? selected : lastOnMainLine } }) }] : []),
    { id: "automations.choose-all", label: "Choose every step", group: "Automations", run: chooseAll },
    ...allSteps(flow.trigger).map((each) => ({
      id: `automations.step:${each.name}`,
      label: `Go to step: ${each.displayName || each.name}`,
      group: "Automations",
      run: () => {
        setChosen([]);
        setPicking(null);
        setSelected(each.name);
        focusBox(each.name);
      },
    })),
  ];

  const toolbar = canEdit ? (
    <>
      <Button size="icon-xs" variant="outline" aria-label="Undo" title={`Undo (${MOD}Z)`} disabled={!history.undo} onClick={undo}>
        <Undo2 />
      </Button>
      <Button size="icon-xs" variant="outline" aria-label="Redo" title={`Redo (${MOD}${MAC ? "⇧Z" : "Y"})`} disabled={!history.redo} onClick={redo}>
        <Redo2 />
      </Button>
    </>
  ) : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col md:flex-row" onKeyDown={onToolKey}>
      <PaletteCommands source="tool:automations-flow" commands={paletteCommands} />
      <p className="sr-only" role="status" aria-live="polite">
        {announcement}
      </p>
      <div ref={chartArea} className="min-h-64 min-w-0 flex-1 max-md:h-1/2">
        <Flowchart
          label="The steps of this automation"
          nodes={nodes}
          edges={edges}
          selected={selected}
          chosen={choosing ? many : undefined}
          onSelect={(id, adding) => {
            const add = chart.items.find((item) => item.id === id && item.shape === "add");
            if (add?.place) setPicking({ mode: "add", place: add.place });
            else if (adding) choose(id);
            else {
              setPicking(null);
              setChosen([]);
              setSelected((current) => (current === id ? null : id));
            }
          }}
          menuFor={menuFor}
          onNodeKey={onNodeKey}
          toolbar={toolbar}
          stickies={stickies}
          stickyActions={
            canEdit
              ? {
                  add: (at) => {
                    const added = addSticky(flow, at);
                    if (added) save(added.flow);
                    else toast("A flow has up to 50 notes.");
                  },
                  change: (id, patch) => save(changeSticky(flow, id, patch)),
                  remove: (id) => save(removeSticky(flow, id)),
                }
              : null
          }
        />
      </div>
      <aside aria-label="Details" className="relative min-h-0 w-full shrink-0 overflow-auto border-t p-3 md:w-96 md:border-t-0 md:border-l max-md:h-1/2">
        {picking ? (
          <StepPicker pieces={pieces} mode={picking.mode === "trigger" ? "trigger" : picking.mode === "replace" ? "replace" : "add"} title={picking.mode === "trigger" ? "Change the trigger" : picking.mode === "replace" ? `Replace ${titleOf(picking.name)}` : "Add a step"} onPick={pick} onCancel={() => setPicking(null)} />
        ) : choosing ? (
          <section aria-label="Steps chosen" className="grid content-start gap-2 text-xs">
            <div className="flex items-center gap-2">
              <h3 className="flex-1 text-[13px] font-medium">{many.length} steps chosen</h3>
              <Button size="icon-xs" variant="ghost" aria-label="Clear the choice" title="Clear the choice (Esc)" onClick={() => setChosen([])}>
                <X />
              </Button>
            </div>
            <ul aria-label="The steps chosen" className="grid gap-0.5">
              {many.map((name) => (
                <li key={name} className="truncate">
                  {titleOf(name)} <span className="font-mono text-muted-foreground">{name}</span>
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap gap-1">
              {canEdit && (
                <Button size="xs" variant="outline" onClick={toggleChosen}>
                  {many.some((each) => !findStep(flow, each)?.skip) ? "Turn them off" : "Turn them on"}
                </Button>
              )}
              <Button size="xs" variant="outline" onClick={() => void copyChosen()}>
                <Copy /> Copy
              </Button>
              {canEdit && (
                <Button size="xs" variant="outline" onClick={cutChosen}>
                  <Scissors /> Cut
                </Button>
              )}
              {canEdit && (
                <Button size="xs" variant="outline" onClick={removeChosen}>
                  <Trash2 /> Remove them
                </Button>
              )}
            </div>
            <p className="text-muted-foreground">Shift-click a box (or Shift+Space on it) to add it or leave it out; {MOD}A chooses every step, and Esc clears the choice. Pasted, copied steps go in one after another.</p>
          </section>
        ) : step ? (
          <>
            <div className="mb-2 flex justify-end">
              <Button size="icon-xs" variant="ghost" aria-label="Back to the runs" title="Back to the runs" onClick={() => setSelected(null)}>
                <X />
              </Button>
            </div>
            <StepPanel
              key={step.name}
              flow={flow}
              step={step}
              pieces={pieces}
              result={results.get(step.name)}
              runSteps={steps && Object.keys(steps).length ? steps : undefined}
              onRunStep={canRun ? () => runStep(step.name) : null}
              onRunFrom={canRun && !isTrigger(step.name) && startsFrom ? () => void run({ mode: "from", step: step.name, retryOf: startsFrom.id }) : null}
              runFromHint={!canRun || isTrigger(step.name) ? null : startsFrom ? null : "Run the whole flow once, and this step and the ones after it can run again from here, with what the steps before gave."}
              path={node.path}
              canRun={canRun}
              onUseEvent={(body) => {
                setPayload(JSON.stringify(body ?? {}, null, 2));
                toast("It's in What to send, beside the runs.");
              }}
              runningStep={starting || (runningHere && live.mode === "step" && live.step === step.name)}
              canEdit={canEdit}
              onChange={save}
              onClose={() => setSelected(null)}
              onAdd={(place) => setPicking({ mode: "add", place })}
              onReplace={() => setPicking(isTrigger(step.name) ? { mode: "trigger" } : { mode: "replace", name: step.name })}
            />
          </>
        ) : (
          <section aria-label="Runs" className="grid content-start gap-3 text-xs">
            <div className="grid gap-1">
              <h3 className="text-[13px] font-medium">{flow.displayName}</h3>
              <p className="font-mono text-[11px] break-all text-muted-foreground">{node.path}</p>
              {canEdit ? (
                <label className="grid gap-1">
                  What it&apos;s for
                  <Textarea className="min-h-10 text-xs md:text-xs" placeholder="A sentence or two for whoever reads it next." value={flow.description ?? ""} onChange={(event) => save({ ...flow, description: event.target.value })} />
                </label>
              ) : (
                flow.description && <p className="whitespace-pre-wrap">{flow.description}</p>
              )}
              <FlowTags flow={flow} canEdit={canEdit} onSave={save} />
              <ErrorFlowField flow={flow} fileId={node.id} canEdit={canEdit} onSave={save} />
              <FlowSettings flow={flow} canEdit={canEdit} onSave={save}>
                {roomEventOf(flow.trigger.settings)?.event === CALLED_FLOW_EVENT && <CallersSetting flow={flow} fileId={node.id} canEdit={canEdit} onSave={save} />}
              </FlowSettings>
            </div>
            {canRun && (
              <section aria-label="Run it" className="grid gap-1">
                <label className="grid gap-1">
                  What to send, as JSON
                  <Textarea aria-describedby={payloadHelp} className="min-h-16 font-mono text-[11px] md:text-[11px]" spellCheck={false} value={payload} onChange={(event) => setPayload(event.target.value)} />
                </label>
                <span id={payloadHelp} className="text-muted-foreground">
                  {triggerPinned ? "The trigger's pinned data is sent instead, on a run by hand: unpin it to send this." : onSchedule ? "The first step gets this as the trigger's output, as a run on the schedule gets its cron_expression, timezone and scheduled_at." : onRoomEvent ? "The first step gets this as the trigger's output, as a run started by the room gets what happened: its event, who, and the files." : <>The first step gets this as {"{{trigger.output.body}}"}.</>}
                </span>
                <div className="flex gap-1">
                  {runningHere ? (
                    <Button size="xs" variant="outline" onClick={() => void stop()}>
                      <Square /> Stop
                    </Button>
                  ) : (
                    <Button size="xs" disabled={starting} title={`Run it (${MOD}Enter)`} onClick={() => void run()}>
                      {starting ? <Loader2 className="animate-spin" /> : <Play />} Run it
                    </Button>
                  )}
                </div>
                {problem && (
                  <p role="alert" className="text-destructive">
                    {problem}
                  </p>
                )}
              </section>
            )}
            {runningHere && (
              <p role="status" className="text-muted-foreground">
                Running…{live.queued ? ` ${live.queued} more waiting.` : ""}
              </p>
            )}
            {!runningHere && shown && (
              <section aria-label="The run shown" className="grid gap-1">
                <p role="status" className={cn("font-medium", shown.status !== "SUCCEEDED" && shown.status !== "PAUSED" && "text-destructive")}>
                  {STATUS_WORDS[shown.status] ?? shown.status}
                  {shown.status === "PAUSED" && waitingFor(shown) ? ` ${waitingFor(shown)}` : ""}
                  {shown.durationMs !== undefined ? ` in ${(shown.durationMs / 1000).toFixed(1)} s` : ""}
                </p>
                {shown.status === "PAUSED" && (
                  <div className="grid gap-1">
                    <p className="text-muted-foreground">
                      {shown.waitpoint?.type === "WEBHOOK"
                        ? "It carries on when its address is called: the step that waits gives the address, as its nextWebhookUrl, to send to whoever answers (an approval's link, say)."
                        : "It carries on by itself then, even with nobody in the room."}
                    </p>
                    {canRun && shown.waitpoint?.type === "DELAY" && (
                      <div>
                        <Button size="xs" variant="outline" onClick={() => void carryOn(shown.id)}>
                          <Play /> Carry on now
                        </Button>
                      </div>
                    )}
                  </div>
                )}
                {shown.message && shown.status !== "SUCCEEDED" && shown.status !== "PAUSED" && (
                  <p className="break-words text-destructive">
                    {shown.failedStep?.displayName ? `${shown.failedStep.displayName}: ` : ""}
                    {(() => {
                      try {
                        return (JSON.parse(shown.message) as { message?: string }).message ?? shown.message;
                      } catch {
                        return shown.message;
                      }
                    })()}
                  </p>
                )}
                {shown.mode === "retry" && <p className="text-muted-foreground">Carried on from an earlier run: what had succeeded wasn&apos;t run again.</p>}
                {shown.mode === "from" && shown.step && <p className="text-muted-foreground">Run from {titleOf(shown.step)}: the steps before it weren&apos;t run again, and gave what they gave on an earlier run.</p>}
                {shown.pinned && shown.pinned.length > 0 && <p className="text-muted-foreground">Pinned, so not run: {shown.pinned.map(titleOf).join(", ")}.</p>}
                {canRun && shown.mode !== "step" && (
                  <div className="flex flex-wrap gap-1">
                    {UNFINISHED.has(shown.status) && (
                      <Button size="xs" variant="outline" title="Runs the flow as it is now, keeping what succeeded and starting again at the step that didn't" onClick={() => void run({ mode: "retry", retryOf: shown.id })}>
                        <RotateCcw /> Carry on from where it stopped
                      </Button>
                    )}
                    {shown.payload !== undefined && (
                      <Button size="xs" variant="ghost" onClick={() => setPayload(JSON.stringify(shown.payload ?? {}, null, 2))}>
                        Use what it was sent
                      </Button>
                    )}
                  </div>
                )}
                {shown.finishedAt && shown.status !== "PAUSED" && shown.kept !== false && (
                  <RunNotes
                    key={shown.id}
                    runId={shown.id}
                    annotation={shown.annotation}
                    canEdit={canRun}
                    ask={ask}
                    onSaved={(annotation) => {
                      queryClient.setQueryData<AutomationRun>(["automations", room.id, "run", shown.id], (before) => (before ? { ...before, annotation } : before));
                      void queryClient.invalidateQueries({ queryKey: ["automations", room.id, "runs"] });
                    }}
                  />
                )}
                <p className="text-muted-foreground">Select a step to see what went in and what came out.</p>
              </section>
            )}
            <section aria-label="Earlier runs" className="grid gap-1">
              <h4 className="font-medium">Runs</h4>
              {runs.isError ? <p className="text-destructive">{failure(runs.error)}</p> : <RunsList runs={runs.data?.runs ?? []} shownId={showId} onShow={setShownRun} titleOf={titleOf} />}
            </section>
            <p className="text-muted-foreground">
              {canEdit ? "Select a box to change it, or use a + to add a step. Right-click a box, or focus it and press its keys: N adds, D turns off, F2 renames, Delete removes, and the arrows move between boxes." : "Select a box to see it, and what it did on a run."}
            </p>
          </section>
        )}
      </aside>
    </div>
  );
}
