"use client";

import { prettyJson } from "@codechatter/contracts";
import { ArrowDown, ArrowDownToLine, ArrowUp, Ban, ChevronRight, Copy, CornerUpLeft, Info, Search } from "lucide-react";
import { useDeferredValue, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { copyText } from "@/lib/clipboard";
import { cn } from "@/lib/utils";

import { formatBytes } from "./format";
import { filterLog, LOG_ENTRIES, type LiveEntry, type LiveLog, type LogFilter } from "./live-log";
import { Segmented } from "./segmented";

/** Longer than this isn't drawn whole; Copy has all of it. */
const SHOWN_CHARS = 100_000;
const PREVIEW_CHARS = 300;
const HEX_BYTES = 1024;

const clock = (at: number) => {
  const time = new Date(at);
  return `${time.toLocaleTimeString([], { hour12: false })}.${String(time.getMilliseconds()).padStart(3, "0")}`;
};

/** A binary message's first bytes, sixteen to a line. */
export function hexText(base64: string): string {
  const bytes = [...atob(base64.slice(0, Math.ceil(HEX_BYTES / 3) * 4))].map((char) => char.charCodeAt(0).toString(16).padStart(2, "0"));
  const lines: string[] = [];
  for (let i = 0; i < Math.min(bytes.length, HEX_BYTES); i += 16) lines.push(bytes.slice(i, i + 16).join(" "));
  return lines.join("\n");
}

/** Events or messages as they come, the newest at the bottom: to filter, open one by one, copy and clear. */
export function LiveLogView({ log, what, bothWays = false, empty, onUseAgain }: { log: LiveLog; what: "events" | "messages"; bothWays?: boolean; empty: string; onUseAgain?: (text: string) => void }) {
  const { entries, dropped } = useSyncExternalStore(log.subscribe, log.snapshot, log.snapshot);
  const [filter, setFilter] = useState<LogFilter>({ text: "", kind: "all" });
  const applied = useDeferredValue(filter);
  const shown = useMemo(() => filterLog(entries, applied), [entries, applied]);
  const [opened, setOpened] = useState<ReadonlySet<number>>(() => new Set());
  const [following, setFollowing] = useState(true);
  const box = useRef<HTMLDivElement>(null);
  const filtered = applied.kind !== "all" || applied.text.trim() !== "";

  const toBottom = () => box.current?.scrollTo({ top: box.current.scrollHeight });
  // New ones stay in view, until you scroll up to read an old one.
  useLayoutEffect(() => {
    if (following) toBottom();
  }, [shown, following]);

  const toggle = (n: number) =>
    setOpened((current) => {
      const next = new Set(current);
      if (!next.delete(n)) next.add(n);
      return next;
    });

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b px-2 py-1">
        <div className="relative min-w-32 flex-1 sm:max-w-64">
          <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input value={filter.text} onChange={(event) => setFilter({ ...filter, text: event.target.value })} placeholder={`Filter ${what}`} aria-label={`Filter ${what}`} spellCheck={false} autoComplete="off" className="h-7 pl-7 text-sm md:text-sm" />
        </div>
        {bothWays && (
          <Segmented
            label="Which messages"
            value={filter.kind}
            onChange={(kind) => setFilter({ ...filter, kind })}
            options={[
              { id: "all", label: "All" },
              { id: "out", label: "Sent" },
              { id: "in", label: "Received" },
            ]}
          />
        )}
        <span className="ml-auto text-xs text-muted-foreground tabular-nums">{filtered ? `${shown.length} of ${entries.length}` : ""}</span>
        <Button
          size="xs"
          variant="ghost"
          disabled={entries.length === 0}
          onClick={() => {
            log.clear();
            setOpened(new Set());
            setFollowing(true);
          }}
        >
          <Ban /> Clear
        </Button>
      </div>
      {dropped > 0 && <p className="shrink-0 border-b bg-panel px-3 py-1 text-xs text-muted-foreground">{`The last ${LOG_ENTRIES.toLocaleString()} at most are kept here: ${dropped.toLocaleString()} older ${dropped === 1 ? "one is" : "ones are"} gone.`}</p>}
      <div className="relative min-h-0 flex-1">
        <div
          ref={box}
          className="h-full overflow-y-auto"
          onScroll={(event) => {
            const { scrollTop, scrollHeight, clientHeight } = event.currentTarget;
            setFollowing(scrollHeight - scrollTop - clientHeight < 24);
          }}
        >
          {shown.length === 0 ? (
            <p className="p-4 text-sm text-muted-foreground">{filtered && entries.length > 0 ? `No ${what} match the filter.` : empty}</p>
          ) : (
            <ol aria-label={what === "events" ? "Events" : "Messages"}>
              {shown.map((entry) => (entry.kind === "note" ? <Note key={entry.n} entry={entry} /> : <Entry key={entry.n} entry={entry} bothWays={bothWays} open={opened.has(entry.n)} onToggle={() => toggle(entry.n)} onUseAgain={onUseAgain} />))}
            </ol>
          )}
        </div>
        {!following && shown.length > 0 && (
          <Button
            size="xs"
            variant="outline"
            className="absolute right-3 bottom-3 bg-background shadow-sm"
            onClick={() => {
              setFollowing(true);
              toBottom();
            }}
          >
            <ArrowDownToLine /> Newest
          </Button>
        )}
      </div>
    </div>
  );
}

function Note({ entry }: { entry: LiveEntry }) {
  return (
    <li className="flex items-start gap-1.5 border-b px-3 py-1 text-xs text-warning">
      <Info className="mt-0.5 size-3 shrink-0" aria-hidden />
      <span className="min-w-0 break-words">{entry.text}</span>
    </li>
  );
}

function Entry({ entry, bothWays, open, onToggle, onUseAgain }: { entry: LiveEntry; bothWays: boolean; open: boolean; onToggle: () => void; onUseAgain?: (text: string) => void }) {
  const Direction = entry.kind === "out" ? ArrowUp : ArrowDown;
  const named = entry.event && entry.event !== "message";
  return (
    <li className={cn("border-b", !open && "[contain-intrinsic-size:auto_1.75rem] [content-visibility:auto]")}>
      <button type="button" aria-expanded={open} onClick={onToggle} className="flex min-h-7 w-full items-center gap-2 px-2 text-left hover:bg-accent max-md:min-h-10">
        <ChevronRight className={cn("size-3.5 shrink-0 text-muted-foreground", open && "rotate-90")} aria-hidden />
        {bothWays && <Direction className={cn("size-3.5 shrink-0", entry.kind === "out" ? "text-brand-text" : "text-muted-foreground")} aria-label={entry.kind === "out" ? "Sent" : "Received"} />}
        {named && <span className="max-w-40 shrink-0 truncate rounded-sm bg-muted px-1 font-mono text-2xs">{entry.event}</span>}
        <span className="min-w-0 flex-1 truncate font-mono text-xs">{entry.binary ? <span className="text-muted-foreground">Binary</span> : entry.text.slice(0, PREVIEW_CHARS) || <span className="text-muted-foreground">Empty</span>}</span>
        <span className="hidden shrink-0 text-2xs text-muted-foreground tabular-nums sm:inline">{formatBytes(entry.size)}</span>
        <time dateTime={new Date(entry.at).toISOString()} className="shrink-0 text-2xs text-muted-foreground tabular-nums">
          {clock(entry.at)}
        </time>
      </button>
      {open && <Whole entry={entry} onUseAgain={onUseAgain} />}
    </li>
  );
}

function Whole({ entry, onUseAgain }: { entry: LiveEntry; onUseAgain?: (text: string) => void }) {
  const text = entry.binary ? hexText(entry.text) : (prettyJson(entry.text) ?? entry.text);
  const again = entry.kind === "out" ? (entry.written ?? entry.text) : null;
  return (
    <div className="grid gap-1.5 bg-panel px-3 py-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        {entry.event && (
          <span>
            Event <span className="font-mono text-foreground">{entry.event}</span>
          </span>
        )}
        {entry.id && (
          <span className="min-w-0 break-all">
            Id <span className="font-mono text-foreground">{entry.id}</span>
          </span>
        )}
        <span>{formatBytes(entry.size)}</span>
        <span className="ml-auto flex items-center gap-0.5">
          {again !== null && onUseAgain && (
            <Button size="xs" variant="ghost" onClick={() => onUseAgain(again)}>
              <CornerUpLeft /> Use again
            </Button>
          )}
          <Button size="xs" variant="ghost" onClick={async () => ((await copyText(entry.text)) ? toast.success(entry.binary ? "Copied, as base64." : "Copied.") : toast.error("Couldn't copy it. Select the text and copy it by hand."))}>
            <Copy /> Copy
          </Button>
        </span>
      </div>
      <pre className="max-h-96 overflow-auto font-mono text-xs break-all whitespace-pre-wrap">{text.slice(0, SHOWN_CHARS)}</pre>
      {(text.length > SHOWN_CHARS || (entry.binary && entry.size > HEX_BYTES)) && <p className="text-xs text-muted-foreground">Showing the start of it. Copy has all of it.</p>}
    </div>
  );
}
