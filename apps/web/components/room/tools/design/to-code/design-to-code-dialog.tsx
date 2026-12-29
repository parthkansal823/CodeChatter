/** "Turn into code with the AI": what's selected in a design, written as a React component or a web page, to compare with the drawing, change by hand, and save among the room's files. */
"use client";

import { HIDDEN_PREFIX, type AiPromptModels, type Steered } from "@codechatter/contracts";
import { createFileAtPath, flatten, listTree, trash } from "@codechatter/workspace-model";
import { exportSvg } from "@codechatter/workspace-model/canvas/export";
import { useQuery } from "@tanstack/react-query";
import { Copy, Save, Sparkles, Square, TriangleAlert } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";

import { openRoomFile } from "@/components/room/editor/editor-opener";
import { useRoom } from "@/components/room/room-context";
import { filesOf } from "@/components/room/setup/project-files";
import { hostsIn, riskIn } from "@/components/room/tools/ai/agent-risks";
import { appliedToast } from "@/components/room/tools/ai/ai-edit";
import { askOnce } from "@/components/room/tools/ai/ask-once";
import { HiddenSecrets, type Hidden } from "@/components/room/tools/ai/hidden-secrets";
import { SteeredNote } from "@/components/room/tools/ai/steered";
import type { Editor } from "@/components/room/tools/canvas/editor";
import { exportContext } from "@/components/room/tools/canvas/export-actions";
import { useCandidateAiOff } from "@/components/room/tools/interview/use-interview";
import { useAiStatus } from "@/components/room/use-ai-status";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api";
import { copyText } from "@/lib/clipboard";
import { cn } from "@/lib/utils";

import { codeFrom, hasScript, type Target } from "./answer";
import { describeDesign, type Outline } from "./describe";
import { DesignPicture, PagePreview } from "./panes";
import { componentName, pathFor, projectOf } from "./place";
import { codeRequest, tooBig, WISH_CHARS } from "./request";

const TARGETS: Array<{ value: Target; label: string }> = [
  { value: "react", label: "React with Tailwind" },
  { value: "html", label: "HTML and CSS" },
];

type Drawn = { outline: Outline; svg: string };
type Result = { code: string; whole: boolean; outline: Outline; hidden: Hidden | null; steered: Steered[]; wishes: string[] };

/** The shapes as they are now: others may have changed them since the dialog opened. */
function look(editor: Editor, ids: readonly string[]): Drawn | null {
  const ctx = exportContext(editor);
  const outline = describeDesign(ids, { shapes: editor.store.all(), styles: editor.store.styles(), resolve: ctx.resolve, canvas: ctx.resolve("var(--background)") });
  const picture = exportSvg([...ids], ctx);
  return outline && picture && { outline, svg: picture.svg };
}

type Props = { editor: Editor; ids: readonly string[]; designName: string; onClose: () => void };

export function DesignToCodeDialog({ editor, ids, designName, onClose }: Props) {
  const { room, me, doc, can } = useRoom();
  const status = useAiStatus();
  const candidateAiOff = useCandidateAiOff();
  const models = useQuery({ queryKey: ["ai-prompt-models", room.id], queryFn: () => api<AiPromptModels>(`/api/rooms/${room.id}/ai/models`), staleTime: 30_000, enabled: status.data?.configured === true });
  const contextChars = models.data?.contextChars;
  const id = useId();
  const [drawn, setDrawn] = useState(() => look(editor, ids));
  const [project] = useState(() => projectOf(filesOf(doc)));
  const [target, setTarget] = useState<Target>(project.target);
  const [wish, setWish] = useState("");
  const [results, setResults] = useState<Partial<Record<Target, Result>>>({});
  /** What has arrived of an answer that's still coming. */
  const [arriving, setArriving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  const busy = arriving !== null;
  const result = busy ? undefined : results[target];
  const name = drawn?.outline.name ?? designName;
  const unavailable = candidateAiOff ? "The interviewer has the AI switched off." : status.data && !status.data.configured ? (status.data.problem ?? "The AI isn't set up on this server.") : null;
  const big = drawn && tooBig(drawn.outline, contextChars);
  /** Until the model's own limit is known, a design too long for it would lose its middle. */
  const blocked = Boolean(unavailable || big || !drawn || models.isLoading);

  const freePath = (kind: Target) => pathFor(kind, name, project, new Set(flatten(listTree(doc)).map((node) => node.path.toLowerCase())));

  const write = async () => {
    const now = look(editor, ids);
    if (!now) return setError("There's nothing left of what was selected. Close this and select something else.");
    setDrawn(now);
    if (tooBig(now.outline, contextChars)) return;
    const controller = new AbortController();
    abort.current?.abort();
    abort.current = controller;
    const { signal } = controller;
    const earlier = results[target];
    const wishes = [...(earlier?.wishes ?? []), ...(wish.trim() ? [wish.trim()] : [])];
    const path = freePath(target);
    let hidden: Hidden | null = null;
    let steered: Steered[] = [];
    setError(null);
    setArriving("");
    try {
      const answer = await askOnce(
        room.id,
        codeRequest({
          outline: now.outline,
          target,
          component: componentName(now.outline.name ?? designName),
          typescript: project.typescript,
          wishes,
          // Without a wish, "Try again" means another try, not the same one.
          ...(earlier && wish.trim() && { before: { path, code: earlier.code } }),
          ...(contextChars && { contextChars }),
        }),
        signal,
        {
          onText: (text) => !signal.aborted && setArriving(codeFrom(text, target)?.code ?? ""),
          onHidden: (found) => (hidden = found),
          // What it read is the design, or its own code from before: neither is a file to open.
          onSteered: (places) => (steered = places.map((place) => ({ ...place, where: "this design", file: false }))),
          refused: "The AI declined to write this.",
          tooLong: "The code was too long for the AI to finish. Select a part of the design, such as the header or one card.",
        },
      );
      if (signal.aborted) return;
      const found = codeFrom(answer, target);
      if (found) {
        setResults((all) => ({ ...all, [target]: { ...found, outline: now.outline, hidden, steered, wishes } }));
        setWish("");
      } else setError("The AI didn't answer with code. Try again, or say it another way.");
    } catch (failure) {
      if (signal.aborted) return;
      setError(failure instanceof TypeError ? "Couldn't reach the server. Check your connection and try again." : failure instanceof Error ? failure.message : "The AI request failed. Try again.");
    }
    setArriving(null);
  };

  const stop = () => {
    abort.current?.abort();
    setArriving(null);
  };

  const save = () => {
    if (!result) return;
    const path = freePath(target);
    const fileId = createFileAtPath(doc, path, `${result.code.trim()}\n`, me.user.id);
    onClose();
    openRoomFile(path, { startLine: 1, startColumn: 1, endLine: 1, endColumn: 1 });
    appliedToast(`Saved as ${path}`, () => (trash(doc, fileId), true));
  };

  const copy = () => void copyText(result?.code ?? "").then((copied) => (copied ? toast.success("Copied") : toast.error("Couldn't copy it.")));
  const edit = (code: string) => setResults((all) => ({ ...all, [target]: { ...all[target]!, code } }));

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      {/* A click beside it doesn't throw away what took a while to write. */}
      <DialogContent className="flex max-h-[92dvh] flex-col sm:max-w-5xl" onInteractOutside={(event) => (busy || Object.keys(results).length > 0) && event.preventDefault()}>
        <DialogHeader>
          <DialogTitle>Turn into code with the AI</DialogTitle>
          <DialogDescription>It writes {drawn?.outline.name ? `“${drawn.outline.name}”` : "what you selected"} the way a person would, so it can grow with its content. For the exact positions, use Copy as HTML and CSS on a frame.</DialogDescription>
        </DialogHeader>
        {/* What's written scrolls; the buttons that use it stay in sight. */}
        <div className="-mx-6 grid min-h-0 grid-cols-[minmax(0,1fr)] gap-4 overflow-y-auto px-6 py-0.5">
          <form
            className="grid gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (!busy && !blocked) void write();
            }}
          >
            <RadioGroup aria-label="What to make" className="flex flex-wrap gap-x-5 gap-y-1" value={target} disabled={busy} onValueChange={(value) => (setTarget(value as Target), setError(null))}>
              {TARGETS.map(({ value, label }) => (
                <div key={value} className="flex min-h-6 items-center gap-2">
                  <RadioGroupItem id={`${id}-${value}`} value={value} />
                  <Label htmlFor={`${id}-${value}`} className="font-normal">
                    {label}
                  </Label>
                </div>
              ))}
            </RadioGroup>
            <div className="flex flex-wrap items-end gap-2">
              <div className="grid min-w-48 flex-1 gap-1.5">
                <Label htmlFor={`${id}-wish`}>{result ? "What to change (optional)" : "Anything to add (optional)"}</Label>
                <Input
                  id={`${id}-wish`}
                  className="h-8"
                  maxLength={WISH_CHARS}
                  disabled={busy}
                  value={wish}
                  placeholder={result ? "Make the button as wide as the card" : "The form is for signing in, so use the right input types"}
                  onChange={(event) => setWish(event.target.value)}
                />
              </div>
              {busy ? (
                // Its own element (key): if Stop turned into the other button under the pointer, that same click would ask again.
                <Button key="stop" type="button" variant="outline" className="h-8" onClick={stop}>
                  <Square /> Stop
                </Button>
              ) : (
                <Button key="write" type="submit" className="h-8" variant={result ? "outline" : "default"} disabled={blocked}>
                  <Sparkles /> {result ? "Try again" : "Write the code"}
                </Button>
              )}
            </div>
            <p role="status" className="text-xs text-muted-foreground empty:hidden">
              {busy ? (arriving ? "Writing…" : "Reading the design…") : (unavailable ?? big ?? "")}
            </p>
            {error && (
              <p role="alert" className="text-xs text-destructive">
                {error}
              </p>
            )}
          </form>

          {result && (
            <div className="grid gap-2 empty:hidden">
              <WorthALook result={result} target={target} path={freePath(target)} />
              {result.steered.length > 0 && <SteeredNote steered={result.steered} asks={false} />}
            </div>
          )}

          {drawn && (
            <div className={cn("grid gap-4", (busy || result) && "md:grid-cols-2")}>
              <DesignPicture svg={drawn.svg} name={name} width={drawn.outline.width} height={drawn.outline.height} />
              {result && target === "html" && <PagePreview html={result.code} width={result.outline.width} height={result.outline.height} />}
              {(busy || result) && (
                <div className={cn("grid min-w-0 content-start gap-1.5", target === "html" && result && "md:col-span-2")}>
                  <Label htmlFor={`${id}-code`} className="text-xs">
                    Its code
                  </Label>
                  <Textarea
                    id={`${id}-code`}
                    spellCheck={false}
                    readOnly={busy}
                    className="field-sizing-fixed h-56 resize-y font-mono text-xs whitespace-pre sm:h-80 md:text-xs"
                    value={result?.code ?? arriving ?? ""}
                    onChange={(event) => edit(event.target.value)}
                  />
                </div>
              )}
            </div>
          )}

          {result && (
            <div className="grid gap-2">
              {result.hidden && <HiddenSecrets hidden={result.hidden} />}
              <NotExact outline={result.outline} target={target} />
            </div>
          )}
        </div>
        {result && (
          <DialogFooter className="-mx-6 flex-row flex-wrap items-center justify-end border-t px-6 pt-4">
            {can("files.edit") && <p className="min-w-0 basis-full text-xs break-all text-muted-foreground sm:mr-auto sm:basis-auto">It goes in {freePath(target)}</p>}
            <Button variant="outline" disabled={!result.code.trim()} onClick={copy}>
              <Copy /> Copy code
            </Button>
            {can("files.edit") && (
              <Button disabled={!result.code.trim()} onClick={save}>
                <Save /> Save as a file
              </Button>
            )}
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** What to know before using it. The design may have told the AI to write some of this, so it's pointed out, not trusted. */
function WorthALook({ result: { code, whole, wishes }, target, path }: { result: Result; target: Target; path: string }) {
  const risk = riskIn({ kind: "create", path, content: code }, undefined, hostsIn(wishes.join("\n")));
  const notes = [
    !whole && "The answer stops partway, so the end of the code may be missing.",
    risk,
    target === "html" && hasScript(code) && "It has a script, which the preview leaves out. Read it before you open the page.",
    code.includes(HIDDEN_PREFIX) && `The design has text that looks like a key or a password. The AI wasn't shown it, so the code says ${HIDDEN_PREFIX}… in its place.`,
  ].filter((note): note is string => Boolean(note));
  if (notes.length === 0) return null;
  return (
    <ul aria-label="Worth a look" className="grid gap-1 rounded-md border border-warning/40 bg-warning-soft px-2.5 py-2 text-xs">
      {notes.map((note) => (
        <li key={note} className="flex min-w-0 items-start gap-1.5">
          <TriangleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0 text-warning-text" />
          <span className="min-w-0 break-words">{note}</span>
        </li>
      ))}
    </ul>
  );
}

const some = (count: number, one: string, many: string) => (count === 1 ? one : `${count} ${many}`);

function NotExact({ outline: { pictures, strokes, shortened }, target }: { outline: Outline; target: Target }) {
  const parts = [
    target === "react" ? "There's no preview of React here, as that would mean running the code: save it and open it in your app." : "The preview runs no scripts, loads nothing and follows no links.",
    "The type is the reader's own system font, and the colours are the ones on your screen now.",
    pictures > 0 && some(pictures, "The picture is a grey box until you put its file in.", "pictures are grey boxes until you put their files in."),
    strokes > 0 && `${some(strokes, "The pen stroke is", "pen strokes are")} only roughly the same shape.`,
    shortened > 0 && `${some(shortened, "One long text was", "long texts were")} sent shortened, so the rest is missing.`,
  ];
  return (
    <p className="text-xs text-muted-foreground">
      <span className="font-medium text-foreground">Not exact: </span>
      {parts.filter(Boolean).join(" ")}
    </p>
  );
}
