"use client";

import type { AgentAction, AgentSegment } from "@codechatter/contracts";
import { Eye, FileDiff, FilePlus, FlaskConical, Pencil, Play, TriangleAlert, Undo2, type LucideIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { AiMarkdown } from "./ai-markdown";
import type { ChatEntry, StepState } from "./history";
import { stepTitle, type Agent } from "./use-agent";

type ActionSegment = Extract<AgentSegment, { type: "action" }>;

const ICONS: Record<AgentAction["kind"], LucideIcon> = { edit: Pencil, create: FilePlus, read: Eye, run: Play, test: FlaskConical };
const APPROVE: Record<AgentAction["kind"], string> = { edit: "Review changes", create: "Review file", read: "Allow", run: "Run", test: "Run tests" };
const STATUS: Partial<Record<StepState["state"], string>> = { running: "Running…", done: "Done", failed: "Failed", skipped: "Skipped" };

type Props = {
  entry: ChatEntry;
  segments: AgentSegment[];
  /** The answer is still arriving. */
  streaming: boolean;
  agent: Agent;
};

/**
 * An agent answer: its text, and each proposed action as a card. A card waits for the person's
 * yes, unless they let the agent take that kind of step by itself. Edits open the diff review first.
 */
export function AgentReply({ entry, segments, streaming, agent }: Props) {
  const steps = entry.steps ?? {};

  const blockedFor = (segment: ActionSegment): string | null => {
    if (streaming) return "Wait for the AI to finish writing.";
    if (!segment.complete) return "The answer stopped before this step was complete.";
    return agent.blocked(segment.action);
  };

  return (
    <div>
      {segments.map((segment, i) =>
        segment.type === "text" ? (
          <AiMarkdown key={`t${i}`} text={segment.text} applyBlocked={null} />
        ) : (
          <StepCard
            key={`a${segment.index}`}
            segment={segment}
            state={steps[segment.index] ?? { state: "pending" }}
            blocked={blockedFor(segment)}
            why={agent.waiting?.entryId === entry.id && agent.waiting.index === segment.index ? agent.waiting.why : null}
            warning={streaming || !segment.complete || steps[segment.index] ? null : agent.warn(segment)}
            onApprove={() => agent.approve(entry.id, segment)}
            onSkip={() => agent.skip(entry.id, segment.index)}
            onUndo={agent.canUndo(steps[segment.index]) ? () => agent.undo(entry.id, segment.index) : null}
            onSee={steps[segment.index]?.fileId ? agent.seeChange(entry.id, segment.index) : null}
          />
        ),
      )}
    </div>
  );
}

function StepCard({
  segment,
  state,
  blocked,
  why,
  warning,
  onApprove,
  onSkip,
  onUndo,
  onSee,
}: {
  segment: ActionSegment;
  state: StepState;
  blocked: string | null;
  /** Why the agent asks about this one, though it may do others by itself. */
  why: string | null;
  /** What to know before saying yes. */
  warning: string | null;
  onApprove: () => void;
  onSkip: () => void;
  onUndo: (() => void) | null;
  onSee: (() => void) | null;
}) {
  const { action } = segment;
  const Icon = ICONS[action.kind];
  const label = stepTitle(action);
  const lines = action.kind === "edit" || action.kind === "create" ? action.content.split("\n").length : 0;
  const note = state.state === "pending" ? (blocked ?? why) : null;
  return (
    <div role="group" aria-label={label} className="my-2 rounded-md border bg-background font-sans">
      <div className="flex items-center gap-2 px-2.5 py-1.5">
        <Icon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        <span className="min-w-0 flex-1 truncate text-sm" title={label}>
          {label}
          {lines > 0 && <span className="text-muted-foreground tabular-nums">{` (${lines} lines)`}</span>}
        </span>
        {state.state === "pending" ? (
          <>
            <Button size="xs" variant="ghost" onClick={onSkip}>
              Skip
            </Button>
            <Button size="xs" disabled={Boolean(blocked)} onClick={onApprove}>
              {APPROVE[action.kind]}
            </Button>
          </>
        ) : (
          <span className={cn("text-xs", state.state === "failed" ? "text-destructive" : "text-muted-foreground")} aria-live="polite">
            {STATUS[state.state]}
          </span>
        )}
      </div>
      {note && note !== warning && <p className="px-2.5 pb-1.5 text-2xs text-muted-foreground">{note}</p>}
      {warning && (
        <p className="flex items-start gap-1.5 px-2.5 pb-1.5 text-2xs break-words text-warning-text">
          <TriangleAlert aria-hidden className="mt-px size-3 shrink-0" /> <span className="min-w-0">{warning}</span>
        </p>
      )}
      {state.note && (
        <div className="flex flex-wrap items-center gap-x-1 gap-y-0.5 border-t px-2.5 py-1.5 text-xs text-muted-foreground">
          <p className="min-w-24 flex-1 break-words">{state.note}</p>
          {(onSee || onUndo) && (
            <div className="-mr-1 ml-auto flex shrink-0">
              {onSee && (
                <Button size="xs" variant="ghost" onClick={onSee}>
                  <FileDiff /> See change
                </Button>
              )}
              {onUndo && (
                <Button size="xs" variant="ghost" onClick={onUndo}>
                  <Undo2 /> Undo
                </Button>
              )}
            </div>
          )}
        </div>
      )}
      {state.detail && (
        <details className="border-t px-2.5 py-1.5 text-xs">
          <summary className="cursor-pointer text-muted-foreground">Details</summary>
          <pre tabIndex={0} aria-label="What it printed" className="mt-1 max-h-48 overflow-auto font-mono text-2xs leading-relaxed whitespace-pre-wrap">{state.detail}</pre>
        </details>
      )}
    </div>
  );
}
