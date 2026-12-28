/** What a page's code printed when it last ran, under the code. It's the room's shared run: everyone here sees it, and the page doesn't keep it. */
"use client";

import type { RunBlock } from "@codechatter/contracts";
import { LoaderCircle, X } from "lucide-react";
import { useEffect, useRef } from "react";

import { Ansi } from "@/components/room/notebook/cell-outputs";
import { useRoom } from "@/components/room/room-context";
import { endedAs, printedLines } from "@/components/room/run-blocks";
import { useBlockRun, useRun } from "@/components/room/run-context";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function CodeOutput({ block }: { block: RunBlock }) {
  const { me } = useRoom();
  const { blocks } = useRun();
  const last = useBlockRun(block);
  const scroller = useRef<HTMLDivElement>(null);
  const text = last ? printedLines(last.output) : "";
  // The newest line stays in sight while it prints.
  useEffect(() => {
    if (scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight;
  }, [text]);
  if (!last) return null;
  const { run, exit } = last;
  const ended = exit && endedAs(exit);
  const who = run.startedBy.id === me.user.id ? "you" : run.startedBy.name;
  return (
    <section aria-label="Output" className="border-t text-xs">
      <div className="flex min-h-7 items-center gap-1.5 px-3 text-muted-foreground">
        <span role="status" className="flex min-w-0 items-center gap-1.5">
          {!ended && <LoaderCircle aria-hidden className="size-3 shrink-0 animate-spin motion-reduce:animate-none" />}
          <span className={cn("truncate", ended && !ended.ok && "text-destructive")}>{ended ? ended.text : "Running…"}</span>
        </span>
        <span className="truncate">Run by {who}</span>
        {ended && (
          <Button variant="ghost" size="icon-xs" aria-label="Hide output" className="-mr-1.5 ml-auto max-sm:size-10" onClick={() => blocks.clear(block)}>
            <X />
          </Button>
        )}
      </div>
      {text ? (
        <div ref={scroller} role="region" aria-label="What it printed" tabIndex={0} className="max-h-80 overflow-auto px-3 pb-2">
          <Ansi text={text} />
        </div>
      ) : (
        ended && <p className="px-3 pb-2 text-muted-foreground">It printed nothing.</p>
      )}
    </section>
  );
}
