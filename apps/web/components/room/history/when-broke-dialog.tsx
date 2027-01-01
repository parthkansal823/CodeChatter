"use client";

import type { WhenBrokeChange, WhenBrokeEvent, WhenBrokeFile, WhenBrokeSide, WhenBrokeVersion } from "@codechatter/contracts";
import { Check, CircleHelp, Loader2, RotateCcw, X } from "lucide-react";
import { useEffect, useEffectEvent, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";

import { FileIcon } from "@/components/room/file-icon";
import { useRoom } from "@/components/room/room-context";
import { putBack } from "@/components/room/source-control/room-files";
import { diffLines, withContext } from "@/components/room/tools/ai/line-diff";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

import { checkpointTitle, requestCheckpoint, useCheckpoints } from "./checkpoints";

type Tried = Extract<WhenBrokeEvent, { type: "tried" }>;
type Ending = Extract<WhenBrokeEvent, { type: "found" | "not-found" | "error" }>;

const time = (at: number) => new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
const nameOf = (version: WhenBrokeVersion) => (version.by ? `${version.by.name}, ${time(version.to)}` : time(version.to));

/** The answer is checked by running both sides of it once more. */
const sameVersion = (a: WhenBrokeVersion, b: WhenBrokeVersion) => a.from === b.from && a.to === b.to && a.by?.id === b.by?.id;

/** The events of one search, as they come. Aborting it stops the search on the server. */
async function* search(roomId: string, body: object, signal: AbortSignal): AsyncGenerator<WhenBrokeEvent> {
  const response = await fetch(`/api/rooms/${roomId}/when-broke`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/x-ndjson" },
    credentials: "include",
    body: JSON.stringify(body),
    signal,
  });
  if (!response.ok || !response.body) {
    const problem = (await response.json().catch(() => null)) as { detail?: string } | null;
    yield { type: "error", message: problem?.detail ?? "The search couldn't start. Try again." };
    return;
  }
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    const lines = (buffer + value).split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) if (line.trim()) yield JSON.parse(line) as WhenBrokeEvent;
  }
}

/**
 * "When did it break?": a command that fails now, tried on the room's earlier versions in a
 * container of its own until the edit that broke it is found: whose, when, and what changed.
 * Given a file that has just failed, or one of its tests, it starts at once. Closing the dialog stops the search.
 */
export function WhenBrokeDialog({ onClose, file: failed }: { onClose: () => void; file?: WhenBrokeFile }) {
  const { room } = useRoom();
  const checkpoints = useCheckpoints();
  const [command, setCommand] = useState("");
  const [file, setFile] = useState(failed);
  const [since, setSince] = useState("");
  const [running, setRunning] = useState(false);
  const [versions, setVersions] = useState<number | null>(null);
  const [trying, setTrying] = useState<WhenBrokeVersion | null>(null);
  const [tried, setTried] = useState<Tried[]>([]);
  const [ending, setEnding] = useState<Ending | null>(null);
  const abort = useRef<AbortController | null>(null);
  const commandId = useId();
  const sinceId = useId();

  async function start() {
    const controller = new AbortController();
    abort.current = controller;
    setRunning(true);
    setVersions(null);
    setTried([]);
    setEnding(null);
    let ended = false;
    try {
      for await (const event of search(room.id, { ...(file ? { file } : { command }), since: since || null }, controller.signal)) {
        if (event.type === "started") setVersions(event.versions);
        else if (event.type === "trying") setTrying(event.version);
        else if (event.type === "tried") setTried((list) => [...list, event]);
        else {
          ended = true;
          setEnding(event);
        }
      }
      if (!ended) setEnding({ type: "error", message: "The search stopped before the end. Try again." });
    } catch {
      if (!controller.signal.aborted) setEnding({ type: "error", message: "The connection was lost. Try again." });
    } finally {
      setTrying(null);
      setRunning(false);
    }
  }

  const begin = useEffectEvent(() => void (failed && start()));
  useEffect(() => {
    // Not in the same breath: in development React mounts everything twice, and a room has one search at a time.
    const soon = setTimeout(begin, 0);
    return () => {
      clearTimeout(soon);
      abort.current?.abort();
    };
  }, []);

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-h-[85dvh] flex-col gap-3 p-5 sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="text-base">When did it break?</DialogTitle>
          <DialogDescription>
            {failed ? "It's tried" : "Give a command that fails now but used to work. It's tried"} on earlier versions of the files, in a separate copy, until the edit that broke it is found.
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            void start();
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor={file ? undefined : commandId} className="text-xs">
                {file ? "What fails" : "Command"}
              </Label>
              {file ? (
                <div className="flex h-8 min-w-0 items-center gap-2 text-xs">
                  <FileIcon name={file.path} />
                  <span className="min-w-0 truncate" title={file.path}>
                    <span className="font-mono">{file.path.split("/").at(-1)}</span>
                    <span className="text-muted-foreground">{file.test ? ", one of its tests" : ", run as now"}</span>
                  </span>
                  <Button type="button" size="xs" variant="ghost" className="ml-auto" disabled={running} onClick={() => setFile(undefined)}>
                    Use a command
                  </Button>
                </div>
              ) : (
                <Input id={commandId} value={command} onChange={(event) => setCommand(event.target.value)} placeholder="npm test" maxLength={500} disabled={running} className="h-8 font-mono text-xs" autoComplete="off" spellCheck={false} autoFocus />
              )}
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor={sinceId} className="text-xs">
                It worked at
              </Label>
              <select id={sinceId} value={since} onChange={(event) => setSince(event.target.value)} disabled={running} className="h-8 min-w-0 rounded-md border bg-background px-2 text-xs disabled:opacity-50">
                <option value="">I don&apos;t know (look back from now)</option>
                {checkpoints?.map((checkpoint) => (
                  <option key={checkpoint.id} value={checkpoint.id}>
                    {checkpointTitle(checkpoint)}, {time(new Date(checkpoint.at).getTime())}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <p className="text-xs text-muted-foreground">No internet and no databases there, and the packages are the ones installed now.{file && !file.test && " Nothing is typed into the program."} Up to a minute for each version. Your files don&apos;t change.</p>
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={running || !(file || command.trim())}>
              {running && <Loader2 className="animate-spin" />}
              {running ? "Looking…" : ending ? "Look again" : "Find it"}
            </Button>
            {running && (
              <Button type="button" size="sm" variant="outline" onClick={() => abort.current?.abort()}>
                Stop
              </Button>
            )}
          </div>
        </form>

        <div className="-mx-5 grid min-h-0 gap-3 overflow-y-auto px-5" aria-live="polite">
          {ending && <Answer ending={ending} />}
          {(versions !== null || tried.length > 0) && (
            <div className="grid gap-1">
              <p className="text-xs font-medium text-muted-foreground">
                {tried.length} tried{versions !== null && <>, of {versions.toLocaleString()} {versions === 1 ? "version" : "versions"}</>}
              </p>
              <ul aria-label="Versions tried" className="grid text-xs">
                {tried.map((one, index) => (
                  <li key={index} className="flex min-h-6 items-center gap-2">
                    <OutcomeIcon outcome={one.outcome} />
                    <span className="w-24 shrink-0">{(one.outcome === "pass" ? "Works" : one.outcome === "fail" ? "Fails" : "Couldn't tell") + (tried.findIndex((other) => sameVersion(other.version, one.version)) < index ? " again" : "")}</span>
                    <span className="min-w-0 truncate text-muted-foreground">{nameOf(one.version)}</span>
                  </li>
                ))}
                {trying && (
                  <li className="flex min-h-6 items-center gap-2 text-muted-foreground">
                    <Loader2 aria-hidden className="size-3.5 animate-spin" />
                    <span className="w-24 shrink-0">Trying</span>
                    <span className="min-w-0 truncate">{nameOf(trying)}</span>
                  </li>
                )}
              </ul>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function OutcomeIcon({ outcome }: { outcome: Tried["outcome"] }) {
  if (outcome === "pass") return <Check aria-hidden className="size-3.5 shrink-0 text-success" />;
  if (outcome === "fail") return <X aria-hidden className="size-3.5 shrink-0 text-destructive" />;
  return <CircleHelp aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />;
}

const NOT_FOUND: Record<Extract<Ending, { type: "not-found" }>["reason"], [title: string, text: string]> = {
  "works-now": ["It works now", "It succeeds on the files as they are, so there's nothing to find. If it still fails for you, the cause isn't in the files: look at the packages, databases or settings."],
  "always-failed": ["No version that works was found", "Every one tried fails, back to the start. Either it never worked, or it needs something that isn't there: the internet, a database, something typed into it, or other packages. If you know when it worked, pick that checkpoint above."],
  flaky: ["It doesn't always fail", "The same version worked once and failed once, so no one edit can be blamed. Something in it depends on time, order or chance."],
  "cannot-run": ["It couldn't be tried", "The program wasn't found, or it took too long, so there's no telling whether it works."],
  "out-of-time": ["It ran out of time", "Fifteen minutes weren't enough. Pick a later checkpoint where it worked, or a quicker command."],
};

function Answer({ ending }: { ending: Ending }) {
  if (ending.type === "error") return <Banner kind="destructive" role="alert">{ending.message}</Banner>;
  if (ending.type === "not-found") {
    const [title, text] = NOT_FOUND[ending.reason];
    return (
      <section aria-label="Answer" className="grid gap-2">
        <h3 className="text-sm font-medium">{title}</h3>
        <p className="text-xs text-muted-foreground">{text}</p>
        <Printed output={ending.output} />
      </section>
    );
  }
  const { bad, good, untried, changes, moreChanges, output } = ending;
  return (
    <section aria-label="Answer" className="grid gap-2">
      <h3 className="text-sm font-medium">{bad.by ? `It broke in ${bad.by.name}’s edit` : "It broke in this edit"}</h3>
      <p className="text-xs text-muted-foreground">
        {time(bad.from)}
        {time(bad.to) !== time(bad.from) && <> to {time(bad.to)}</>}. The version before, from {nameOf(good)}, works.
        {untried > 0 && (
          <span className="text-foreground">
            {" "}
            {untried === 1 ? "One version" : `${untried} versions`} between the two couldn&apos;t be tried, so it may have been there.
          </span>
        )}
      </p>
      <ul aria-label="What changed" className="grid gap-2">
        {changes.map((change) => (
          <ChangedFile key={change.path} change={change} />
        ))}
      </ul>
      {moreChanges > 0 && <p className="text-xs text-muted-foreground">And {moreChanges} more files.</p>}
      <Printed output={output} />
    </section>
  );
}

function Printed({ output }: { output: string }) {
  if (!output.trim()) return null;
  return (
    <details className="text-xs">
      <summary className="flex min-h-6 cursor-pointer items-center text-muted-foreground hover:text-foreground">What it printed</summary>
      <pre tabIndex={0} aria-label="What it printed" className="max-h-60 overflow-auto rounded-md border bg-panel p-2 font-mono text-xs whitespace-pre-wrap">
        {output.trim()}
      </pre>
    </details>
  );
}

const textOf = (side: WhenBrokeSide) => (side && "text" in side ? side.text : null);

function ChangedFile({ change }: { change: WhenBrokeChange }) {
  const { doc, provider, me, can } = useRoom();
  const [busy, setBusy] = useState(false);
  const before = textOf(change.before);
  const what = change.before === null ? "new file" : change.after === null ? "deleted" : "changed";
  const special = [change.before, change.after].find((side) => side !== null && "note" in side);
  const rows = useMemo(() => (special ? [] : withContext(diffLines(textOf(change.before) ?? "", textOf(change.after) ?? ""), 2)), [change, special]);

  async function restore() {
    if (before === null) return;
    setBusy(true);
    try {
      await requestCheckpoint(provider, "pre_restore", `Before putting back ${change.path}`.slice(0, 100));
      putBack(doc, [{ path: change.path, kind: "modified" }], new Map([[change.path, before]]), me.user.id, "history");
      toast.success(`Put back ${change.path} as it was. History has the files from just before.`);
    } catch (error) {
      toast.error(`Nothing changed: the files as they are couldn't be saved first. ${error instanceof Error ? error.message : ""}`);
    } finally {
      setBusy(false);
    }
  }

  let body: ReactNode;
  if (special) body = <p className="p-2 text-xs text-muted-foreground">{"note" in special && special.note === "binary" ? "A binary file, so there are no lines to show." : "Too long to show here."}</p>;
  else
    body = (
      <pre tabIndex={0} aria-label={`What changed in ${change.path}`} className="max-h-72 overflow-auto py-1 font-mono text-xs">
        {rows.map((row, index) =>
          row.kind === "gap" ? (
            <div key={index} className="px-2 text-muted-foreground">
              … {row.count} {row.count === 1 ? "line" : "lines"}
            </div>
          ) : (
            <div key={index} className={cn("min-w-max px-2", row.kind === "add" && "bg-success-soft", row.kind === "del" && "bg-destructive-soft")}>
              <span className="select-none">{row.kind === "add" ? "+ " : row.kind === "del" ? "- " : "  "}</span>
              {row.text}
            </div>
          ),
        )}
      </pre>
    );
  return (
    <li className="overflow-hidden rounded-md border">
      <div className="flex min-h-8 items-center gap-1.5 border-b bg-panel px-2 text-xs">
        <FileIcon name={change.path.slice(change.path.lastIndexOf("/") + 1)} />
        <span className="min-w-0 truncate font-medium">{change.path}</span>
        <span className="shrink-0 text-muted-foreground">{what}</span>
        {can("files.edit") && before !== null && (
          <Button size="sm" variant="ghost" className="ml-auto h-6 text-xs" disabled={busy} title="Later edits to this file go too. The files as they are now are saved in History first." aria-label={`Put back ${change.path}`} onClick={() => void restore()}>
            <RotateCcw className="size-3.5" />
            Put back
          </Button>
        )}
      </div>
      {body}
    </li>
  );
}
