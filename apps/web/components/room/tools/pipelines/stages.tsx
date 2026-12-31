/** A pipeline as cards in the order they run, each with its steps: how a run is going, or, before there is one, what it would do. Choosing a step shows its output. */
"use client";

import type { PipelineFile, PipelineRun, PipelineStageRun, PipelineStepRun } from "@codechatter/contracts";

import { cn } from "@/lib/utils";

import { STATE_WORDS, stepId, stepWords, tookFor, whenInWords } from "./model";
import { StateIcon } from "./state-icon";

/** `alone`: the stage is this one command, so its name and time are above it already. */
function Step({ step, id, now, selected, alone, onSelect }: { step: PipelineStepRun; id: string; now: number; selected: boolean; alone: boolean; onSelect: (id: string) => void }) {
  const time = alone ? null : tookFor(step, now);
  return (
    <button
      type="button"
      aria-pressed={selected}
      // Nothing to show for one that never started.
      disabled={step.startedAt === null}
      onClick={() => onSelect(id)}
      title={step.run}
      className={cn("flex min-h-6 w-full items-center gap-1.5 rounded-sm px-1 text-left text-xs outline-none enabled:hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring", selected && "bg-selected font-medium")}
    >
      <StateIcon state={step.state} word={stepWords(step.state)} />
      <span className={cn("min-w-0 flex-1 truncate", alone && "font-mono text-[11px]")}>{alone ? step.run.trim().split("\n")[0] : step.name}</span>
      {step.tries > 1 && <span className="shrink-0 text-muted-foreground">{step.tries} tries</span>}
      {time && <span className="shrink-0 text-muted-foreground tabular-nums">{time}</span>}
    </button>
  );
}

function Notes({ stage }: { stage: Pick<PipelineStageRun, "ask" | "last" | "when"> & { answer?: PipelineStageRun["answer"] } }) {
  const only = whenInWords(stage.when);
  return (
    <>
      {(only || stage.last) && <span className="text-[11px] text-muted-foreground">{only ?? "Always runs"}</span>}
      {stage.ask && !stage.answer && <span className="text-[11px] text-muted-foreground">Asks first: {stage.ask}</span>}
      {stage.answer && (
        <span className="text-[11px] text-muted-foreground">
          {stage.answer.by || "Someone"} said {stage.answer.yes ? "yes" : "no"}
        </span>
      )}
    </>
  );
}

const CARD = "flex min-w-0 flex-col gap-1.5 rounded-lg border bg-panel p-2";
const LIST = "grid grid-cols-[repeat(auto-fill,minmax(min(100%,12rem),1fr))] gap-2";

export function RunStages({ run, now, selected, onSelect }: { run: PipelineRun; now: number; selected: string | null; onSelect: (id: string) => void }) {
  return (
    <ol aria-label="Stages" className={LIST}>
      {run.stages.map((stage, at) => {
        const time = tookFor(stage, now);
        return (
          <li key={at} className={cn(CARD, stage.state === "running" && "border-info/50", stage.state === "asking" && "border-warning/50", stage.state === "failed" && "border-destructive/50", (stage.state === "skipped" || stage.state === "waiting") && "border-dashed")}>
            <div className="flex items-center gap-1.5">
              <StateIcon state={stage.state} quiet />
              <h4 className="min-w-0 flex-1 truncate text-[13px] font-medium" title={stage.name}>
                {stage.name}
              </h4>
              <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">
                {STATE_WORDS[stage.state]}
                {time && stage.state !== "skipped" ? ` · ${time}` : ""}
              </span>
            </div>
            <Notes stage={stage} />
            {stage.steps.length > 0 && (
              <ul className="grid gap-0.5">
                {stage.steps.map((step, number) => {
                  const id = stepId(at, number);
                  return (
                    <li key={id} className="min-w-0">
                      <Step step={step} id={id} now={now} selected={selected === id} alone={stage.steps.length === 1 && step.name === stage.name} onSelect={onSelect} />
                    </li>
                  );
                })}
              </ul>
            )}
          </li>
        );
      })}
    </ol>
  );
}

/** What its file says it does, for one that hasn't run yet. */
export function PlannedStages({ stages }: { stages: PipelineFile["stages"] }) {
  return (
    <ol aria-label="Stages" className={LIST}>
      {stages.map((stage, at) => {
        // One command, again and again: what's different each time says more.
        const matrix = stage.steps.length > 1 && stage.steps.every((step) => step.run === stage.steps[0]!.run);
        return (
          <li key={at} className={cn(CARD, "border-dashed")}>
            <div className="flex items-center gap-1.5">
              <StateIcon state={null} />
              <h4 className="min-w-0 flex-1 truncate text-[13px] font-medium" title={stage.name}>
                {stage.name}
              </h4>
            </div>
            <Notes stage={stage} />
            <ul className="grid gap-0.5">
              {stage.steps.map((step, number) => (
                <li key={number} className="truncate px-1 font-mono text-[11px] text-muted-foreground" title={step.run}>
                  {matrix ? step.name : step.run.trim().split("\n")[0]}
                </li>
              ))}
            </ul>
          </li>
        );
      })}
    </ol>
  );
}
