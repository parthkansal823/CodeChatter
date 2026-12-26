/** "Ask for a command" over a terminal: say what you want in your own words, look at the command the AI suggests, change it, and run it or not. Nothing reaches the terminal by itself. */
"use client";

import { flatten, listTree } from "@codechatter/workspace-model";
import { CornerDownLeft, Play, Sparkles, Square, TriangleAlert, X } from "lucide-react";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";

import { useRoom } from "@/components/room/room-context";
import { askOnce } from "@/components/room/tools/ai/ask-once";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import { canBeTyped, commandRequest, riskOf, suggestionFrom, type Suggestion } from "./ask-command";

type Props = {
  /** Put this in the terminal; `run` presses Enter too. */
  type: (command: string, run: boolean) => void;
  /** The end of what the terminal shows. */
  screen: () => string;
  onClose: () => void;
};

export function AskCommand({ type, screen, onClose }: Props) {
  const { room, doc } = useRoom();
  const id = useId();
  const [wish, setWish] = useState("");
  const [withScreen, setWithScreen] = useState(false);
  const [asking, setAsking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [found, setFound] = useState<Suggestion | null>(null);
  const [command, setCommand] = useState("");
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  const ask = async (event: FormEvent) => {
    event.preventDefault();
    if (!wish.trim() || asking) return;
    const mine = new AbortController();
    abort.current = mine;
    setAsking(true);
    setProblem(null);
    setFound(null);
    try {
      const paths = flatten(listTree(doc)).filter((node) => node.kind === "file").map((node) => node.path);
      const answer = await askOnce(room.id, commandRequest(wish.trim(), paths, withScreen ? screen() : ""), AbortSignal.any([mine.signal, AbortSignal.timeout(120_000)]), {
        refused: "The model declined to answer.",
        tooLong: "The model's answer was cut off. Try again.",
      });
      if (mine.signal.aborted) return;
      const suggestion = suggestionFrom(answer);
      if (suggestion?.command) {
        setFound(suggestion);
        setCommand(suggestion.command);
      } else setProblem(suggestion?.why ?? "The AI didn't give a command that can be used. Try saying it another way.");
    } catch (error) {
      if (!mine.signal.aborted) setProblem(error instanceof DOMException && error.name === "TimeoutError" ? "The AI took too long. Try again." : error instanceof Error ? error.message : "Couldn't ask the AI. Try again.");
    } finally {
      if (abort.current === mine) setAsking(false);
    }
  };
  const stop = () => {
    abort.current?.abort();
    setAsking(false);
  };

  // The model's own warning is about its command: once that's changed, only what we find in it counts.
  const risk = found && (riskOf(command) ?? (command === found.command ? found.risk : null));
  const usable = canBeTyped(command);
  const use = (run: boolean) => {
    if (!usable) return;
    type(command.trim(), run);
    onClose();
  };

  return (
    <section
      aria-label="Ask for a command"
      className="absolute inset-x-2 bottom-2 z-10 grid max-h-[calc(100%-1rem)] gap-2 overflow-y-auto rounded-lg border bg-popover p-2.5 text-sm shadow-raised"
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.stopPropagation();
        onClose();
      }}
    >
      <form onSubmit={(event) => void ask(event)} className="flex items-center gap-2">
        <Sparkles aria-hidden className="size-4 shrink-0 text-brand" />
        <Input autoFocus aria-label="What do you want to do?" value={wish} maxLength={1000} placeholder="What do you want to do? For example: find the ten largest files" onChange={(event) => setWish(event.target.value)} className="h-8 min-w-0 flex-1" />
        {/* Their own keys: as one element, Stop would turn into the submit button under the click, and ask again. */}
        {asking ? (
          <Button key="stop" type="button" size="sm" variant="outline" onClick={stop}><Square /> Stop</Button>
        ) : (
          <Button key="ask" type="submit" size="sm" variant={found ? "outline" : "default"} disabled={!wish.trim()}>{found ? "Ask again" : "Ask"}</Button>
        )}
        <Button type="button" size="icon-sm" variant="ghost" aria-label="Close" onClick={onClose}><X /></Button>
      </form>
      {!found && (
        <div className="flex items-center gap-2 pl-6">
          <Checkbox id={`${id}-screen`} checked={withScreen} onCheckedChange={(checked) => setWithScreen(checked === true)} />
          <Label htmlFor={`${id}-screen`} className="text-xs font-normal text-muted-foreground">Send the end of this terminal too, for questions about what it shows</Label>
        </div>
      )}
      <p role="status" className={asking ? "pl-6 text-xs text-muted-foreground" : "sr-only"}>{asking ? "Working out a command…" : found ? `Suggested: ${found.command}` : ""}</p>
      {problem && <p role="alert" className="pl-6 text-xs text-muted-foreground">{problem}</p>}
      {found && (
        <form
          aria-label="The suggested command"
          className="grid gap-2 border-t pt-2 pl-6"
          onSubmit={(event) => {
            event.preventDefault();
            use(!risk);
          }}
        >
          <Input autoFocus aria-label="The command" spellCheck={false} autoComplete="off" value={command} onChange={(event) => setCommand(event.target.value)} className="h-8 font-mono" />
          {found.why && <p className="text-xs text-muted-foreground">{found.why}</p>}
          {risk && (
            <p role="alert" className="flex items-start gap-1.5 text-xs">
              <TriangleAlert aria-hidden className="mt-px size-3.5 shrink-0 text-warning" /> {risk}
            </p>
          )}
          {/* With something to lose, Enter only puts it in the terminal: running it takes a press of its own. */}
          <div className="flex flex-wrap gap-2">
            <Button type={risk ? "button" : "submit"} size="sm" variant={risk ? "outline" : "default"} disabled={!usable} className={risk ? "order-2" : undefined} onClick={risk ? () => use(true) : undefined}>
              <Play /> {risk ? "Run it anyway" : "Run"}
            </Button>
            <Button type={risk ? "submit" : "button"} size="sm" variant={risk ? "default" : "outline"} disabled={!usable} onClick={risk ? undefined : () => use(false)}>
              <CornerDownLeft /> Put it in the terminal
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}
