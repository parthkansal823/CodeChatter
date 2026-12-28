"use client";

import { isPlain, STATUS_LABEL, type StatusKind, type StatusNow } from "@codechatter/contracts";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

import { untilText } from "./ends";
import { useStatusOf } from "./use-status";

const COLOUR: Record<StatusKind, string> = { available: "text-success", busy: "text-warning", away: "text-muted-foreground", dnd: "text-destructive" };

/** A status as a shape of its own, so it doesn't take colour to tell them apart: a disc, a diamond, a ring, and a disc with a bar across. */
export function StatusMark({ kind, size = 10, className }: { kind: StatusKind; size?: number; className?: string }) {
  return (
    <svg aria-hidden="true" data-status={kind} viewBox="0 0 10 10" width={size} height={size} className={cn("shrink-0", COLOUR[kind], className)}>
      {kind === "busy" ? (
        <path d="M5 0 10 5 5 10 0 5Z" fill="currentColor" />
      ) : kind === "away" ? (
        <circle cx="5" cy="5" r="3.75" fill="none" stroke="currentColor" strokeWidth="2.5" />
      ) : (
        <circle cx="5" cy="5" r="5" fill="currentColor" />
      )}
      {kind === "dnd" && <path d="M2.5 5h5" className="stroke-background" strokeWidth="2" />}
    </svg>
  );
}

/** "Busy: in a review, until 3:40 PM", or nothing for someone who's just available. */
export function statusText(status: StatusNow): string {
  if (isPlain(status)) return "";
  const until = untilText(status.until);
  return `${STATUS_LABEL[status.kind]}${status.message && `: ${status.message}`}${until && `, ${until}`}`;
}

/** An avatar with its person's status on the corner. Someone who's just available has no mark: most people, most of the time. */
export function WithStatus({ personId, name, size, className, children }: { personId: string; name: string; size: number; className?: string; children: ReactNode }) {
  const status = useStatusOf(personId);
  const words = statusText(status);
  return (
    <span title={words ? `${name}. ${words}` : name} className={cn("relative inline-flex shrink-0", className)}>
      {children}
      {words && (
        <>
          <span className="absolute -right-1 -bottom-1 rounded-full bg-background p-0.5">
            <StatusMark kind={status.kind} size={Math.max(8, Math.round(size * 0.36))} />
          </span>
          <span className="sr-only"> ({words})</span>
        </>
      )}
    </span>
  );
}

/** A person's status in words, on a line of its own under their name. */
export function StatusLine({ personId, className }: { personId: string; className?: string }) {
  const words = statusText(useStatusOf(personId));
  if (!words) return null;
  return <span title={words} className={cn("block truncate text-xs text-muted-foreground", className)}>{words}</span>;
}

/** The same words after a name, where there's only a line: in a tooltip. */
export function StatusAfter({ personId }: { personId: string }) {
  const words = statusText(useStatusOf(personId));
  return words && <span className="block opacity-80">{words}</span>;
}
