/** What a step printed, as it prints it. A long one opens at its end, where the error is; the rest is a click away. Give it a `key` of the run and the step. */
"use client";

import type { PipelineLog } from "@codechatter/contracts";
import { Sparkles } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { stepWords, tookFor, type ShownStep } from "./model";
import type { Ask } from "./shared";
import { StateIcon } from "./state-icon";

const READ_EVERY_MS = 1000;
/** Beyond this the page itself gets slow. The sandbox keeps 2 MB of a step at most. */
const MOST_SHOWN = 2_500_000;

type Shown = { text: string; from: number; next: number; read: boolean };

export function StepOutput({ runId, shown, now, live, ask, onWhy }: { runId: string; shown: ShownStep; now: number; live: boolean; ask: Ask; onWhy: ((output: string) => void) | null }) {
  const { stage, step, id } = shown;
  const [log, setLog] = useState<Shown>({ text: "", from: 0, next: 0, read: false });
  const [trouble, setTrouble] = useState(false);
  const box = useRef<HTMLPreElement>(null);
  // Follows the end, until someone scrolls up to read.
  const following = useRef(true);
  const at = useRef<Shown>(log);
  const reading = useRef(false);

  /** Reads on from where it is until there's no more. `from` starts over from there. */
  const read = async (from?: number) => {
    if (reading.current) return;
    reading.current = true;
    try {
      let begin: number | undefined = from ?? (at.current.read ? at.current.next : undefined);
      if (from !== undefined) at.current = { text: "", from, next: from, read: true };
      for (;;) {
        const part: PipelineLog = await ask<PipelineLog>({ op: "log", id: runId, step: id, ...(begin !== undefined && { from: begin }) });
        const first = !at.current.read;
        at.current = { text: (at.current.text + part.text).slice(-MOST_SHOWN), from: first ? part.from : at.current.from, next: part.next, read: true };
        if (part.next >= part.size || part.next === begin) break;
        begin = part.next;
      }
      setLog(at.current);
      setTrouble(false);
    } catch {
      setTrouble(true);
    } finally {
      reading.current = false;
    }
  };
  const readOn = useEffectEvent(() => void read());

  const going = live && step.state === "running";
  useEffect(() => {
    // Once as it opens, and once more as the step ends, for its last words.
    readOn();
    if (!going) return;
    const timer = setInterval(readOn, READ_EVERY_MS);
    return () => clearInterval(timer);
  }, [going]);

  useEffect(() => {
    if (box.current && following.current) box.current.scrollTop = box.current.scrollHeight;
  }, [log.text]);

  const time = tookFor(step, now);
  const failed = step.state === "failed" || step.state === "warned";
  return (
    <section aria-label={`Output of ${step.name}`} className="flex min-h-48 min-w-0 flex-1 flex-col rounded-lg border bg-panel">
      <header className="flex min-h-8 flex-wrap items-center gap-x-2 gap-y-1 border-b px-2 py-1 text-xs">
        <StateIcon state={step.state} quiet />
        <h4 className="min-w-0 truncate font-medium">{step.name === stage.name ? step.name : `${stage.name}: ${step.name}`}</h4>
        <span className="text-muted-foreground tabular-nums">
          {stepWords(step.state)}
          {time ? ` · ${time}` : ""}
        </span>
        <div className="ml-auto flex items-center gap-1">
          {log.from > 0 && (
            <Button
              size="xs"
              variant="ghost"
              onClick={() => {
                following.current = false;
                void read(0).then(() => box.current && (box.current.scrollTop = 0));
              }}
            >
              Show from the start
            </Button>
          )}
          {failed && onWhy && (
            <Button size="xs" variant="outline" onClick={() => onWhy(at.current.text)}>
              <Sparkles /> Ask the AI why
            </Button>
          )}
        </div>
      </header>
      {step.message && step.state !== "succeeded" && <p className={cn("border-b px-2 py-1 text-xs", step.state === "failed" ? "text-destructive" : "text-muted-foreground")}>{step.message}</p>}
      <pre
        ref={box}
        tabIndex={0}
        role="group"
        aria-label="What it printed"
        onScroll={(event) => {
          const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
          following.current = scrollHeight - scrollTop - clientHeight < 24;
        }}
        className="max-h-[60vh] min-h-32 flex-1 overflow-auto p-2 font-mono text-xs whitespace-pre-wrap outline-none [overflow-wrap:anywhere] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset @3xl:max-h-none"
      >
        <span className="text-muted-foreground select-none">$ {step.run.trim()}</span>
        {"\n"}
        {log.text}
        {!log.text && log.read && !going && <span className="text-muted-foreground">It printed nothing.</span>}
        {trouble && <span className="text-destructive">Couldn&apos;t read its output just now.</span>}
      </pre>
    </section>
  );
}
