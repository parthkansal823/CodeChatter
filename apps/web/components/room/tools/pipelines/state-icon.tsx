/** A run's, stage's or step's state as an icon in its status colour. The word goes beside it, or in its label. */
import type { PipelinePartState } from "@codechatter/contracts";
import { CircleAlert, CircleCheck, CircleDashed, CircleHelp, CircleSlash, Clock, Loader2, TriangleAlert, type LucideIcon } from "lucide-react";

import { cn } from "@/lib/utils";

import { STATE_WORDS } from "./model";

const LOOKS: Record<PipelinePartState, [icon: LucideIcon, className: string]> = {
  waiting: [Clock, "text-muted-foreground"],
  running: [Loader2, "animate-spin text-info motion-reduce:animate-none"],
  asking: [CircleHelp, "text-warning"],
  succeeded: [CircleCheck, "text-success"],
  warned: [TriangleAlert, "text-warning"],
  failed: [CircleAlert, "text-destructive"],
  stopped: [CircleSlash, "text-muted-foreground"],
  lost: [CircleAlert, "text-destructive"],
  skipped: [CircleDashed, "text-muted-foreground"],
};

/** `state` null: it hasn't run yet. `quiet`: its word is beside it already. `word`: another word for it. */
export function StateIcon({ state, quiet = false, word, className }: { state: PipelinePartState | null; quiet?: boolean; word?: string; className?: string }) {
  const [Icon, look] = state ? LOOKS[state] : ([CircleDashed, "text-muted-foreground"] as const);
  return (
    <>
      <Icon aria-hidden className={cn("size-3.5 shrink-0", look, className)} />
      {!quiet && <span className="sr-only">{word ?? (state ? STATE_WORDS[state] : "Not run yet")}</span>}
    </>
  );
}
