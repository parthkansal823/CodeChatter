"use client";

import type { AgentLevel } from "@codechatter/contracts";
import { Check, CirclePause, Hand, Loader2, Square, Undo2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

import { TOKEN_LIMITS } from "./agent-auto";
import type { Agent, AgentStatus } from "./use-agent";
import { formatCount, formatTokens } from "./usage-meter";

const ICONS: Record<AgentStatus["kind"], React.ReactNode> = {
  working: <Loader2 className="size-3.5 shrink-0 animate-spin text-muted-foreground" aria-hidden />,
  waiting: <Hand className="size-3.5 shrink-0 text-warning" aria-hidden />,
  paused: <CirclePause className="size-3.5 shrink-0 text-warning" aria-hidden />,
  finished: <Check className="size-3.5 shrink-0 text-success" aria-hidden />,
};

/** What the agent is doing by itself, over the message box: stop it, let it carry on, or put back what it changed. */
export function AgentBar({ agent }: { agent: Agent }) {
  const { status, undoAll, used } = agent;
  // The region is there before it has something to say, so that's read out.
  return (
    <div role="status" aria-label="The agent">
      {status && (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-t px-3 py-1.5 text-xs">
          {ICONS[status.kind]}
          <p className="min-w-40 flex-1 break-words">{status.text}</p>
          {used.inputTokens + used.outputTokens > 0 && <span className="text-2xs text-muted-foreground tabular-nums">{formatTokens(used)}</span>}
          {(status.kind === "working" || status.kind === "waiting") && (
            <Button size="xs" variant="outline" onClick={agent.stop} aria-label="Stop the agent">
              <Square className="fill-current" /> Stop
            </Button>
          )}
          {(status.kind === "paused" || status.kind === "finished") && undoAll && (
            <Button size="xs" variant="ghost" onClick={undoAll}>
              <Undo2 /> Undo all
            </Button>
          )}
          {status.kind === "paused" && (
            <Button size="xs" onClick={agent.carryOn}>
              Carry on
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

const LEVELS: Array<[AgentLevel, string]> = [
  ["ask", "Nothing: ask each time"],
  ["safe", "Read and run files"],
  ["edits", "Change files too"],
];

/** What it may do without asking first. */
export function AgentLevelSelect({ agent }: { agent: Agent }) {
  return (
    <div className="mb-1.5">
      <div className="flex items-center gap-1.5">
        <span className="text-2xs text-muted-foreground">Without asking</span>
        <Select value={agent.level} onValueChange={(value) => agent.setLevel(value as AgentLevel)}>
          <SelectTrigger size="sm" aria-label="What the agent may do without asking" className="gap-1 px-2 text-xs data-[size=sm]:h-6">
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper" align="start">
            {LEVELS.map(([level, label]) => (
              <SelectItem key={level} value={level} disabled={level === "edits" && !agent.mayChangeFiles}>
                {level === "edits" && !agent.mayChangeFiles ? `${label} (off in this organisation)` : label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {agent.level !== "ask" && (
        <div className="mt-1 flex items-center gap-1.5">
          <span className="text-2xs text-muted-foreground">Stop to ask after</span>
          <Select value={String(agent.tokenLimit)} onValueChange={(value) => agent.setTokenLimit(Number(value))}>
            <SelectTrigger size="sm" aria-label="What one task may use before the agent stops to ask" className="gap-1 px-2 text-xs data-[size=sm]:h-6">
              <SelectValue />
            </SelectTrigger>
            <SelectContent position="popper" align="start">
              {TOKEN_LIMITS.map((limit) => (
                <SelectItem key={limit} value={String(limit)}>
                  {limit ? `${limit < 1_000_000 ? formatCount(limit) : "1M"} tokens` : "No limit"}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      {agent.level === "edits" && (
        <p className="mt-1 text-2xs text-muted-foreground">It still asks before files with secrets, files others have open, setup files and addresses you haven&apos;t mentioned. You can undo it all, and History keeps the files from before.</p>
      )}
    </div>
  );
}
