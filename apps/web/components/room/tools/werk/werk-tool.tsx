/** The Werk panel: ask n8n's open-source agent about the room's files, or have it change them, and watch each step it takes in the sandbox. */
"use client";

import { WERK_LIMITS, type WerkAction, type WerkMode } from "@codechatter/contracts";
import { findByPath, flatten } from "@codechatter/workspace-model";
import { ArrowUp, Bot, Check, CircleSlash, Eye, FileText, Loader2, PencilLine, Search, Square, SquarePen, Terminal, Wrench, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { useFileTree } from "@/components/room/hooks";
import { useRoom } from "@/components/room/room-context";
import { AiMarkdown } from "@/components/room/tools/ai/ai-markdown";
import type { RoomToolProps } from "@/components/room/tools/registry";
import { useAiStatus } from "@/components/room/use-ai-status";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";

import { filesChanged, type WerkStep, type WerkTurn } from "./turns";
import { useWerk } from "./use-werk";

const STARTERS: Record<WerkMode, string[]> = {
  look: ["Explain how this project fits together", "Find bugs, and say how you'd fix them", "What's missing before this could be used for real?"],
  change: ["Write tests for this project and make them pass", "Find a bug and fix it", "Write a README that says how to run this"],
};

const ACTION_ICONS = { read: FileText, search: Search, edit: PencilLine, run: Terminal, other: Wrench } satisfies Record<WerkAction["kind"], typeof FileText>;
const ACTION_WORDS = { read: "Read", search: "Searched for", edit: "Changed", run: "Ran", other: "Used" } satisfies Record<WerkAction["kind"], string>;

const seconds = (ms: number) => (ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))} s` : `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s`);

function StepRow({ step }: { step: WerkStep }) {
  const icon = step.state === "working" ? <Loader2 className="size-3.5 animate-spin text-brand" /> : step.state === "ok" ? <Check className="size-3.5 text-success" /> : <X className="size-3.5 text-destructive" />;
  const state = { working: "Working", ok: "Done", failed: "Didn't work" }[step.state];
  const heading = (
    <>
      <span className="mt-0.5 shrink-0" aria-hidden>
        {icon}
      </span>
      <span className="min-w-0 flex-1 break-words">
        {step.title}
        <span className="sr-only">, {state}</span>
        {step.problem && <span className="block text-destructive">{step.problem}</span>}
      </span>
    </>
  );
  if (step.actions.length === 0) return <div className="flex gap-2 py-1 text-xs">{heading}</div>;
  return (
    <details className="group text-xs">
      <summary className="flex cursor-pointer list-none gap-2 rounded-sm py-1 outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring">
        {heading}
        <span className="shrink-0 text-muted-foreground group-open:hidden">{step.actions.length === 1 ? "1 action" : `${step.actions.length} actions`}</span>
      </summary>
      <ul className="mt-0.5 mb-1.5 ml-1.5 grid gap-1 border-l pl-3.5">
        {step.actions.map((action, index) => {
          const Icon = ACTION_ICONS[action.kind];
          return (
            <li key={index} className="min-w-0">
              <span className={cn("flex items-start gap-1.5", action.ok ? "text-muted-foreground" : "text-destructive")}>
                <Icon className="mt-0.5 size-3 shrink-0" aria-hidden />
                <span className="min-w-0 break-words">
                  {ACTION_WORDS[action.kind]} <span className="font-mono">{action.subject}</span>
                  {!action.ok && ", which failed"}
                </span>
              </span>
              {action.output && (
                <pre tabIndex={0} role="group" aria-label={`What ${action.subject.slice(0, 60)} printed`} className="mt-1 max-h-48 overflow-auto rounded-sm border bg-background p-1.5 font-mono break-words whitespace-pre-wrap outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  {action.output}
                </pre>
              )}
            </li>
          );
        })}
      </ul>
    </details>
  );
}

function Turn({ turn, paths, openPath }: { turn: WerkTurn; paths: readonly string[]; openPath: (path: string) => void }) {
  const files = filesChanged(turn);
  return (
    <article aria-label={`Task: ${turn.task.slice(0, 80)}`} className="grid gap-2 border-t pt-3 first:border-t-0 first:pt-0">
      <p className="border-l-2 border-[var(--me)] pl-2.5 text-sm break-words whitespace-pre-wrap">{turn.task}</p>
      <div className="grid gap-0.5">
        {turn.parts.map((part, index) => (part.kind === "text" ? <AiMarkdown key={index} text={part.text} paths={paths} applyBlocked={null} /> : <StepRow key={part.id} step={part} />))}
        {turn.state === "working" && turn.parts.at(-1)?.kind !== "step" && (
          <p className="flex items-center gap-2 py-1 text-xs text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" aria-hidden /> Thinking
          </p>
        )}
      </div>
      {turn.answer && <AiMarkdown text={turn.answer} paths={paths} applyBlocked={null} />}
      {turn.state === "failed" && (
        <p role="alert" className="text-xs text-destructive">
          {turn.problem}
        </p>
      )}
      {turn.state === "stopped" && (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <CircleSlash className="size-3.5" aria-hidden /> You stopped it.{files.length > 0 && " What it had changed is still in the files."}
        </p>
      )}
      {files.length > 0 && (
        <section aria-label="Files it changed" className="grid gap-1 rounded-md border bg-card p-2.5 text-xs shadow-raised">
          <p className="font-medium">{files.length === 1 ? "1 file changed" : `${files.length} files changed`}</p>
          <ul className="grid">
            {files.map((path) => (
              <li key={path} className="min-w-0">
                {paths.includes(path) ? (
                  <button type="button" onClick={() => openPath(path)} className="block w-full truncate rounded-sm py-1 text-left font-mono underline decoration-border underline-offset-4 outline-none hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring">
                    {path}
                  </button>
                ) : (
                  <span className="block truncate py-1 font-mono text-muted-foreground">{path}</span>
                )}
              </li>
            ))}
          </ul>
          <p className="text-muted-foreground">To undo it, open History and restore the checkpoint from before Werk.</p>
        </section>
      )}
      {turn.state === "done" && <p className="text-2xs text-muted-foreground">Took {seconds(turn.ms)}</p>}
    </article>
  );
}

export default function WerkTool({ openFile }: RoomToolProps) {
  const { doc, can } = useRoom();
  const { data: status } = useAiStatus();
  const tree = useFileTree();
  const paths = useMemo(() => flatten(tree).filter((node) => node.kind === "file").map((node) => node.path), [tree]);
  const { turns, busy, start, stop, clear } = useWerk();
  const mayChange = can("files.edit") && can("terminal.open");
  // Coming back to a conversation, it may do what it last might.
  const [mode, setMode] = useState<WerkMode>(() => (mayChange ? (turns.at(-1)?.mode ?? "look") : "look"));
  const [task, setTask] = useState("");
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const off = status && !status.configured ? (status.problem ?? "AI isn't set up on this server.") : null;

  useEffect(() => {
    if (stick.current) scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  }, [turns]);

  const send = (text: string) => {
    if (!text.trim() || busy || off) return;
    stick.current = true;
    setTask("");
    void start(text.trim(), mode);
  };
  const openPath = (path: string) => {
    const node = findByPath(doc, path);
    if (node) openFile(node.id);
  };

  return (
    <section aria-label="Werk" className="flex h-full min-h-0 flex-col bg-panel">
      <div className="flex h-9 shrink-0 items-center gap-1 border-b px-1.5">
        <ToggleGroup type="single" size="sm" value={mode} disabled={busy} aria-label="What Werk may do" onValueChange={(value) => value && setMode(value as WerkMode)}>
          <ToggleGroupItem value="look" className="gap-1.5 px-2 text-xs">
            <Eye /> Look only
          </ToggleGroupItem>
          <ToggleGroupItem value="change" className="gap-1.5 px-2 text-xs" disabled={!mayChange} title={mayChange ? undefined : "You can't change files in this room."}>
            <PencilLine /> Make changes
          </ToggleGroupItem>
        </ToggleGroup>
        <Button size="icon-xs" variant="ghost" className="ml-auto" aria-label="New conversation" title="New conversation" onClick={clear} disabled={busy || turns.length === 0}>
          <SquarePen />
        </Button>
      </div>

      <div
        ref={scroller}
        onScroll={(event) => {
          const box = event.currentTarget;
          stick.current = box.scrollHeight - box.scrollTop - box.clientHeight < 60;
        }}
        className="min-h-0 flex-1 overflow-y-auto p-3"
        role="log"
        aria-label="Conversation with Werk"
        aria-busy={busy}
      >
        {turns.length === 0 ? (
          <EmptyState
            size="panel"
            icon={Bot}
            tone="blue"
            title="Give Werk a task"
            actions={
              <div className="grid w-full gap-1.5">
                {STARTERS[mode].map((starter) => (
                  <Button key={starter} size="sm" variant="outline" className="h-auto min-h-8 w-full justify-start py-1.5 text-left text-xs whitespace-normal" disabled={Boolean(off)} onClick={() => send(starter)}>
                    {starter}
                  </Button>
                ))}
              </div>
            }
          >
            <p>Werk is n8n&apos;s open-source agent. It works through a task by itself in this room&apos;s sandbox: reading files, running commands and checking its work.</p>
            <p>{mode === "look" ? "Now it only looks, and changes nothing." : "Now it can change files and run commands. Everyone in the room sees the changes as they happen, and History keeps a checkpoint from before."}</p>
          </EmptyState>
        ) : (
          <div className="grid gap-4">
            {turns.map((turn) => (
              <Turn key={turn.id} turn={turn} paths={paths} openPath={openPath} />
            ))}
          </div>
        )}
      </div>

      <form
        className="grid shrink-0 gap-1.5 border-t p-2"
        onSubmit={(event) => {
          event.preventDefault();
          send(task);
        }}
      >
        {off && (
          <p role="alert" className="text-xs text-destructive">
            {off}
          </p>
        )}
        <div className="flex items-end gap-1 rounded-md border border-input bg-background p-1.5 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring">
          <textarea
            aria-label="Task for Werk"
            value={task}
            rows={2}
            maxLength={WERK_LIMITS.taskChars}
            disabled={Boolean(off)}
            placeholder={mode === "look" ? "Ask about the code" : "Say what to build or fix"}
            className="max-h-40 min-h-11 flex-1 resize-none bg-transparent px-1.5 py-1 text-sm outline-none [field-sizing:content] placeholder:text-muted-foreground disabled:cursor-not-allowed"
            onChange={(event) => setTask(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
              event.preventDefault();
              send(task);
            }}
          />
          {busy ? (
            <Button type="button" size="icon-sm" variant="outline" aria-label="Stop Werk" title="Stop Werk" onClick={stop}>
              <Square />
            </Button>
          ) : (
            <Button type="submit" size="icon-sm" aria-label="Start Werk" title="Start Werk" disabled={!task.trim() || Boolean(off)}>
              <ArrowUp />
            </Button>
          )}
        </div>
      </form>
    </section>
  );
}
