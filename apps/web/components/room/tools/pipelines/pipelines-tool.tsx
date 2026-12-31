/**
 * The Pipelines tool: the room's own checks, tests and builds, stage by stage, as Jenkins has them. Each pipeline is a file in pipelines/, run in the room's
 * sandbox (sandbox/image/pipeline.py), where a run goes on with nobody looking. Everyone in the room sees the same runs, live.
 */
"use client";

import { isPipelinePath, pipelineIsOver, PIPELINE_TRIGGER_WORDS, type PipelineFile, type PipelineList, type PipelineRun, type PipelineRunSummary, type PipelineStatus } from "@codechatter/contracts";
import { createFileAtPath, flatten, textOf } from "@codechatter/workspace-model";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, FileCode, ListChecks, Loader2, Play, Plus, Square, Zap } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { ToolMark } from "@/components/room/tools/tool-mark";
import { useFileTree } from "@/components/room/hooks";
import { LoadError } from "@/components/room/load-error";
import { useRoom } from "@/components/room/room-context";
import { useAiRequests } from "@/components/room/tools/ai/ai-requests";
import { useCandidateAiOff } from "@/components/room/tools/interview/use-interview";
import type { RoomToolProps } from "@/components/room/tools/registry";
import { useAiStatus } from "@/components/room/use-ai-status";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { formatBytes } from "@/lib/blobs";
import { formatRelativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";

import { askingStage, keptBy, STATE_WORDS, stepOf, stepToShow, tookFor, whyItFailed, type ShownStep } from "./model";
import { StepOutput } from "./output";
import { failure, when, type Ask } from "./shared";
import { PlannedStages, RunStages } from "./stages";
import { freePath, starterPipeline } from "./starter";
import { Starts, useStarts } from "./starts";
import { StateIcon } from "./state-icon";

// A file just changed takes a moment to reach the sandbox: this looks again until it has.
const LOOK_AGAIN_MS = [1200, 4000, 8000];
const GOING_MS = 1000;
const QUIET_MS = 6000;

/** The time, going on while something runs. */
function useNow(going: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!going) return;
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, [going]);
  return now;
}

const startedBy = (run: PipelineRunSummary) => (run.trigger === "manual" ? (run.by ?? "Someone") : `Started ${PIPELINE_TRIGGER_WORDS[run.trigger]}${run.by && run.trigger !== "schedule" ? `, ${run.by}` : ""}`);

function Rail({ pipelines, more, chosen, status, onChoose }: { pipelines: PipelineFile[]; more: number; chosen: string | null; status: PipelineStatus | undefined; onChoose: (path: string) => void }) {
  const starts = useStarts();
  return (
    <nav aria-label="Pipelines in this room" className="grid content-start gap-0.5">
      <ul className="grid gap-0.5">
        {pipelines.map((pipeline) => {
          const going = status?.running?.path === pipeline.path ? status.running : null;
          const last = going ?? pipeline.last;
          const byItself = starts.data?.some((one) => one.path === pipeline.path && one.enabled);
          return (
            <li key={pipeline.path}>
              <button
                type="button"
                aria-current={chosen === pipeline.path ? "true" : undefined}
                onClick={() => onChoose(pipeline.path)}
                className={cn("flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring", chosen === pipeline.path && "bg-selected hover:bg-selected")}
              >
                <StateIcon state={pipeline.problem ? "failed" : (last?.state ?? null)} quiet className="mt-0.5" />
                <span className="grid min-w-0 flex-1">
                  <span className="flex min-w-0 items-center gap-1">
                    <span className="truncate font-medium">{pipeline.name}</span>
                    {byItself && <Zap role="img" aria-label="Starts by itself" className="size-3 shrink-0 text-muted-foreground" />}
                  </span>
                  <span className="truncate text-xs text-muted-foreground">
                    {pipeline.problem ? "Its file has a mistake" : last ? `${STATE_WORDS[last.state]}${pipelineIsOver(last.state) ? ` · ${formatRelativeTime(new Date(last.finishedAt ?? last.queuedAt))}` : ""}` : "Not run yet"}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {more > 0 && <p className="px-2 text-xs text-muted-foreground">And {more} more: this shows the first {pipelines.length}.</p>}
    </nav>
  );
}

function History({ runs, shown, onShow }: { runs: PipelineRunSummary[]; shown: string | null; onShow: (id: string) => void }) {
  return (
    <section aria-label="Runs" className="grid content-start gap-1">
      <h3 className="px-2 text-xs font-medium text-muted-foreground">Runs</h3>
      <ul className="grid gap-0.5">
        {runs.map((run) => (
          <li key={run.id}>
            <button
              type="button"
              aria-current={shown === run.id ? "true" : undefined}
              onClick={() => onShow(run.id)}
              className={cn("flex w-full items-start gap-2 rounded-md px-2 py-1 text-left text-xs outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring", shown === run.id && "bg-selected hover:bg-selected")}
            >
              <StateIcon state={run.state} className="mt-0.5" />
              <span className="grid min-w-0 flex-1">
                <span className="truncate">{when(run.queuedAt)}</span>
                <span className="truncate text-muted-foreground">{startedBy(run)}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** What the run's steps kept, to download. */
function Kept({ run, roomId }: { run: PipelineRun; roomId: string }) {
  const steps = keptBy(run);
  if (steps.length === 0) return null;
  return (
    <section aria-label="Files this run kept" className="grid gap-1.5">
      <h4 className="text-xs font-medium text-muted-foreground">Files this run kept</h4>
      <ul className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        {steps.map(({ id, name, kept }) => (
          <li key={id} className="min-w-0 text-xs">
            {kept.problem ? (
              <span className="text-muted-foreground [overflow-wrap:anywhere]">
                <span className="font-medium text-foreground">{name}:</span> {kept.problem}
              </span>
            ) : (
              <Button asChild size="xs" variant="outline" className="max-w-full">
                <a href={`/api/rooms/${roomId}/pipelines/runs/${run.id}/kept/${id}`} download aria-label={`Download what ${name} kept`}>
                  <Download /> <span className="truncate">{name}</span>
                  <span className="shrink-0 font-normal text-muted-foreground">
                    {kept.files} {kept.files === 1 ? "file" : "files"}, {formatBytes(kept.bytes)}
                  </span>
                </a>
              </Button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** One run: how it's going or went, a question it asks, its stages, what it kept, and what a step printed. */
function RunView({ run, roomId, ask, act, onWhy }: { run: PipelineRun; roomId: string; ask: Ask; act: (action: () => Promise<unknown>) => Promise<void>; onWhy: ((step: ShownStep, output: string) => void) | null }) {
  const live = !pipelineIsOver(run.state);
  const now = useNow(live);
  const [choice, setChoice] = useState<string | null>(null);
  // The step someone chose, else the one that matters now.
  const shown = stepOf(run, choice) ?? stepToShow(run);
  const asking = askingStage(run);
  const [answering, setAnswering] = useState(false);
  const answer = async (yes: boolean) => {
    setAnswering(true);
    await act(() => ask({ op: "answer", id: run.id, stage: asking!.at, yes }));
    setAnswering(false);
  };
  const time = tookFor(run, now);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="flex items-start gap-2">
        <StateIcon state={run.state} quiet className="mt-0.5 size-4" />
        <div className="min-w-0">
          <p role="status" className="font-medium">
            {run.stopping && live ? "Stopping" : STATE_WORDS[run.state]}
            {run.state === "waiting" ? ": another run is going" : ""}
          </p>
          <p className="text-xs text-muted-foreground">
            {when(run.queuedAt)} · {startedBy(run)}
            {time ? <span className="tabular-nums"> · {time}</span> : null}
          </p>
          {run.message && <p className={cn("text-xs [overflow-wrap:anywhere]", run.state === "failed" || run.state === "lost" ? "text-destructive" : "text-muted-foreground")}>{run.message}</p>}
        </div>
      </div>
      {asking && !run.stopping && (
        <Banner
          kind="warning"
          role="alert"
          title={asking.stage.ask}
          action={
            <span className="flex gap-1">
              <Button size="xs" disabled={answering} onClick={() => void answer(true)}>
                Yes, go on
              </Button>
              <Button size="xs" variant="outline" disabled={answering} onClick={() => void answer(false)}>
                No, stop
              </Button>
            </span>
          }
        >
          <p className="text-xs">“{asking.stage.name}” is waiting. With no answer in an hour, the run stops.</p>
        </Banner>
      )}
      <RunStages run={run} now={now} selected={shown?.id ?? null} onSelect={setChoice} />
      <Kept run={run} roomId={roomId} />
      {shown && <StepOutput key={shown.id} runId={run.id} shown={shown} now={now} live={live} ask={ask} onWhy={onWhy && ((output) => onWhy(shown, output))} />}
    </div>
  );
}

export default function PipelinesTool({ openFile }: RoomToolProps) {
  const { room, doc, me, can } = useRoom();
  const tree = useFileTree();
  const queryClient = useQueryClient();
  const canEdit = can("files.edit");
  const ai = useAiStatus();
  const candidateAiOff = useCandidateAiOff();
  const ask = useCallback<Ask>(<T,>(input: Parameters<Ask>[0]) => api<T>(`/api/rooms/${room.id}/pipelines`, { method: "POST", json: input }), [room.id]);

  // The files as they are in the editor: which there are, and what they say.
  const files = useMemo(() => flatten(tree).filter((node) => node.kind === "file"), [tree]);
  const ids = useMemo(() => files.filter((node) => isPipelinePath(node.path)).map((node) => `${node.id} ${node.path}`).sort().join("\n"), [files]);
  const hasFiles = ids !== "";

  const list = useQuery({ queryKey: ["pipelines", room.id, "list"], queryFn: () => ask<PipelineList>({ op: "list" }), staleTime: 0, refetchOnMount: "always", retry: false, refetchInterval: (query) => (query.state.data?.pipelines.length === 0 && hasFiles ? 3000 : false) });
  const status = useQuery({
    queryKey: ["pipelines", room.id, "status"],
    queryFn: () => ask<PipelineStatus>({ op: "status" }),
    staleTime: 0,
    retry: false,
    enabled: list.isSuccess,
    // A run shows as it happens, whoever or whatever started it.
    refetchInterval: (query) => (query.state.data?.running || query.state.data?.waiting.length ? GOING_MS : QUIET_MS),
  });

  const [edits, setEdits] = useState(0);
  useEffect(() => {
    const texts = ids.split("\n").filter(Boolean).map((line) => textOf(doc, line.split(" ")[0]!));
    const changed = () => setEdits((count) => count + 1);
    for (const text of texts) text?.observe(changed);
    return () => {
      for (const text of texts) text?.unobserve(changed);
    };
  }, [doc, ids]);
  const version = `${ids}#${edits}`;
  const seenVersion = useRef(version);
  useEffect(() => {
    if (seenVersion.current === version) return;
    seenVersion.current = version;
    const timers = LOOK_AGAIN_MS.map((ms) => setTimeout(() => void queryClient.invalidateQueries({ queryKey: ["pipelines", room.id, "list"] }), ms));
    return () => timers.forEach(clearTimeout);
  }, [version, queryClient, room.id]);

  // Something started or ended: what each pipeline last did has changed.
  const running = status.data?.running ?? null;
  // A sandbox that has gone to sleep says nothing of its runs. That's no news, and asking for them again would only wake it.
  const heard = status.data?.last ? `${status.data.last.id}-${status.data.last.state}-${running?.id}-${status.data.waiting.map((one) => one.id).join()}` : null;
  const [pulse, setPulse] = useState(heard);
  if (heard && heard !== pulse) setPulse(heard);
  const seenPulse = useRef(pulse);
  useEffect(() => {
    if (seenPulse.current === pulse) return;
    const first = seenPulse.current === null;
    seenPulse.current = pulse;
    if (!first) void queryClient.invalidateQueries({ queryKey: ["pipelines", room.id, "list"] });
  }, [pulse, queryClient, room.id]);

  const [path, setPath] = useState<string | null>(null);
  const [runId, setRunId] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);

  const pipelines = list.data?.pipelines ?? [];
  const chosen = pipelines.find((one) => one.path === path) ?? pipelines.find((one) => one.path === running?.path) ?? pipelines[0] ?? null;
  const runs = useQuery({ queryKey: ["pipelines", room.id, "runs", chosen?.path, pulse], queryFn: () => ask<{ runs: PipelineRunSummary[] }>({ op: "runs", path: chosen!.path }), staleTime: 0, retry: false, enabled: Boolean(chosen), placeholderData: (before) => (before?.runs[0]?.path === chosen?.path ? before : undefined) });
  const history = runs.data?.runs ?? [];
  // The run someone chose, else the one that's going, else the last there was.
  const wanted = history.find((one) => one.id === runId)?.id ?? (running?.path === chosen?.path ? running?.id : null) ?? history.find((one) => one.state !== "waiting")?.id ?? history[0]?.id ?? null;
  const wantedState = history.find((one) => one.id === wanted)?.state;
  const one = useQuery({
    queryKey: ["pipelines", room.id, "run", wanted, wantedState],
    queryFn: () => ask<PipelineRun>({ op: "run", id: wanted! }),
    staleTime: 0,
    retry: false,
    enabled: Boolean(wanted) && running?.id !== wanted,
    placeholderData: (before) => (before?.id === wanted ? before : undefined),
  });
  const run = running && running.id === wanted ? running : (one.data ?? null);

  const act = async (action: () => Promise<unknown>) => {
    setProblem(null);
    try {
      await action();
    } catch (error) {
      setProblem(failure(error));
    }
    await queryClient.invalidateQueries({ queryKey: ["pipelines", room.id, "status"] });
  };
  const start = async () => {
    setStarting(true);
    await act(async () => {
      const { id } = await ask<{ id: string }>({ op: "start", path: chosen!.path });
      setPath(chosen!.path);
      // What's just been started is what's shown, even while it waits its turn.
      setRunId(id);
    });
    setStarting(false);
  };

  // A file just made isn't in the workspace's list until the tree has caught up, and opening it closes this tool.
  const [making, setMaking] = useState<string | null>(null);
  useEffect(() => {
    const node = making ? files.find((file) => file.path === making) : null;
    if (node) openFile(node.id);
  }, [making, files, openFile]);
  const create = () => {
    const byPath = new Map(files.map((file) => [file.path, file.id]));
    const paths = [...byPath.keys()];
    const next = freePath(paths);
    createFileAtPath(doc, next, starterPipeline({ paths, read: (each) => textOf(doc, byPath.get(each) ?? "")?.toString().slice(0, 100_000) ?? "" }), me.user.id);
    return next;
  };
  const fileId = chosen ? files.find((file) => file.path === chosen.path)?.id : undefined;
  // It's in the editor, and on its way to the sandbox.
  const coming = hasFiles && pipelines.length === 0;

  const mayAsk = Boolean(ai.data?.configured) && can("room.chat") && !candidateAiOff;
  const why = (step: ShownStep, output: string) => useAiRequests.getState().ask({ mode: "explain-error", prompt: whyItFailed(run!.name, step, output), attach: { run: false, file: false, selection: false } });

  const going = run && !pipelineIsOver(run.state);
  return (
    <section aria-label="Pipelines" className="@container flex h-full min-h-0 flex-col bg-background">
      <header className="flex min-h-9 shrink-0 flex-wrap items-center gap-2 border-b bg-chrome px-3 py-1">
        <ToolMark id="pipelines" />
        <h2 className="font-medium">Pipelines</h2>
        {canEdit && pipelines.length > 0 && (
          <Button size="xs" variant="ghost" className="ml-auto" onClick={() => setMaking(create())}>
            <Plus /> New pipeline
          </Button>
        )}
      </header>

      {list.isPending || (coming && !list.isError) ? (
        <div role="status" aria-label="Reading the pipelines" aria-busy className="grid gap-2 p-3">
          <Skeleton className="h-5 w-48" />
          <Skeleton className="h-32 w-full" />
        </div>
      ) : list.isError ? (
        <LoadError title="Couldn’t load the pipelines" message={failure(list.error)} retrying={list.isFetching} onRetry={() => void list.refetch()} />
      ) : !chosen ? (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <EmptyState
            icon={ListChecks}
            tone="blue"
            as="h3"
            title="Check, test and build in one go"
            actions={
              canEdit && (
                <Button onClick={() => create()}>
                  <Plus /> Make a pipeline
                </Button>
              )
            }
          >
            <p>A pipeline runs your commands stage by stage in this room&apos;s sandbox: by hand, on a schedule, or after a commit. The first one is made from the files that are here, and you can change it.</p>
            <p>
              Each is a file in <span className="font-mono">pipelines/</span>.
            </p>
          </EmptyState>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto @3xl:flex-row @3xl:overflow-hidden">
          <div className="grid shrink-0 content-start gap-3 border-b p-2 @3xl:w-60 @3xl:overflow-y-auto @3xl:border-r @3xl:border-b-0">
            <Rail
              pipelines={pipelines}
              more={list.data.more}
              chosen={chosen.path}
              status={status.data}
              onChoose={(next) => {
                setPath(next);
                setRunId(null);
                setProblem(null);
              }}
            />
            {history.length > 0 && (
              <div className="max-h-40 overflow-y-auto @3xl:max-h-none @3xl:overflow-visible">
                <History runs={history} shown={wanted} onShow={setRunId} />
              </div>
            )}
          </div>

          <div className="flex min-w-0 flex-1 flex-col gap-3 p-3 @3xl:overflow-y-auto">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="min-w-0 truncate text-sm font-medium">{chosen.name}</h3>
              {fileId && (
                <Button size="xs" variant="ghost" onClick={() => openFile(fileId)}>
                  <FileCode /> <span className="font-mono">{chosen.path}</span>
                </Button>
              )}
              <div className="ml-auto flex items-center gap-1">
                {going && (
                  <Button size="xs" variant="outline" onClick={() => void act(() => ask({ op: "stop", id: run.id }))}>
                    <Square /> {run.stopping ? "Stop now" : "Stop"}
                  </Button>
                )}
                <Button size="xs" disabled={Boolean(chosen.problem) || starting} onClick={() => void start()}>
                  {starting ? <Loader2 className="animate-spin" /> : <Play />} Run
                </Button>
              </div>
            </div>
            {problem && (
              <Banner kind="destructive" role="alert">
                {problem}
              </Banner>
            )}
            {chosen.problem ? (
              <Banner kind="destructive" title="Its file can’t be read" action={fileId && <Button size="xs" variant="outline" onClick={() => openFile(fileId)}>Open it</Button>}>
                <p className="text-xs">{chosen.problem}</p>
              </Banner>
            ) : (
              <Starts key={chosen.path} pipeline={chosen} />
            )}
            {run ? (
              <RunView key={run.id} run={run} roomId={room.id} ask={ask} act={act} onWhy={mayAsk ? why : null} />
            ) : wanted ? (
              one.isError ? (
                <LoadError title="Couldn’t load that run" message={failure(one.error)} retrying={one.isFetching} onRetry={() => void one.refetch()} />
              ) : (
                <Skeleton className="h-32 w-full" />
              )
            ) : (
              !chosen.problem && <PlannedStages stages={chosen.stages} />
            )}
          </div>
        </div>
      )}
    </section>
  );
}
