/** "Draw a diagram with the AI": from the selection, the open file or your own words, drawn and checked before it's saved as a .mmd file everyone can edit. */
"use client";

import { AI_LIMITS, type AiChatInput, type AiTurn } from "@codechatter/contracts";
import { createFileAtPath, findByPath, textOf, type TreeNode } from "@codechatter/workspace-model";
import { Copy, Save, Square, Workflow } from "lucide-react";
import { useTheme } from "next-themes";
import { useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";

import { getActiveEditor } from "@/components/room/editor/active-editor";
import { openRoomFile } from "@/components/room/editor/editor-opener";
import { MermaidPreview } from "@/components/room/editor/mermaid-preview";
import { problemOf, type Problem } from "@/components/room/editor/mermaid-problem";
import { renderDiagram } from "@/components/room/editor/mermaid-renderer";
import { useEditorUi } from "@/components/room/editor/ui-store";
import { useAiStatus } from "@/components/room/editor/use-inline-completions";
import { useRoom } from "@/components/room/room-context";
import { useCandidateAiOff } from "@/components/room/tools/interview/use-interview";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import { copyText } from "@/lib/clipboard";

import { diagramFrom, diagramPath, repairQuestion } from "./answer";
import { askForDiagram } from "./ask";

type Source = "selection" | "file" | "words";
type Stage = "ask" | "drawing" | "checking" | "fixing" | "done";
const STAGE_TEXT: Partial<Record<Stage, string>> = { drawing: "Drawing…", checking: "Checking that it draws…", fixing: "It didn't draw, so the AI is fixing it…" };

function selectedCode(file: TreeNode | null) {
  const editor = getActiveEditor();
  const range = editor?.getSelection();
  const text = file && range && !range.isEmpty() ? (editor?.getModel()?.getValueInRange(range) ?? "") : "";
  return text.trim() && range ? { text, startLine: range.startLineNumber, endLine: range.endLineNumber } : null;
}

export function AiDiagramDialog({ activeFile, onClose }: { activeFile: TreeNode | null; onClose: () => void }) {
  const { room, me, doc, can } = useRoom();
  const { resolvedTheme } = useTheme();
  const status = useAiStatus();
  const candidateAiOff = useCandidateAiOff();
  const id = useId();
  // As they were when the dialog opened: focus has left the editor since.
  const [selection] = useState(() => selectedCode(activeFile));
  const [file] = useState(() => (activeFile && !/\.(?:mmd|mermaid)$/i.test(activeFile.name) && textOf(doc, activeFile.id)?.toString().trim() ? activeFile : null));
  const [source, setSource] = useState<Source>(selection ? "selection" : file ? "file" : "words");
  const [words, setWords] = useState("");
  const [stage, setStage] = useState<Stage>("ask");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  const codeBox = useRef<HTMLTextAreaElement>(null);
  useEffect(() => () => abort.current?.abort(), []);

  const busy = stage === "drawing" || stage === "checking" || stage === "fixing";
  const unavailable = candidateAiOff ? "The interviewer has the AI switched off." : status.data && !status.data.configured ? "The AI isn't set up on this server." : null;
  const ready = !busy && !unavailable && (source !== "words" || Boolean(words.trim()));

  /** What's wrong with an answer's diagram, or null when it draws. */
  const check = async (diagram: string | null, signal: AbortSignal): Promise<Problem | "none" | null> => {
    if (!diagram) return "none";
    try {
      await renderDiagram(diagram, resolvedTheme === "dark", () => !signal.aborted);
      return null;
    } catch (problem) {
      return problemOf(problem, diagram);
    }
  };

  const draw = async () => {
    const controller = new AbortController();
    abort.current?.abort();
    abort.current = controller;
    const { signal } = controller;
    const context: AiChatInput["context"] = { runOutput: false };
    if (source === "selection" && selection && activeFile) context.selection = { path: activeFile.path, ...selection, text: selection.text.slice(0, AI_LIMITS.selectionChars) };
    if (source === "file" && file) context.file = { path: file.path, text: (textOf(doc, file.id)?.toString() ?? "").slice(0, AI_LIMITS.fileChars) };
    const extra = words.trim();
    const question = source === "words" ? extra : [`Draw a diagram of how the ${source === "selection" ? "selected code" : "active file"} works.`, extra].filter(Boolean).join("\n");
    const messages: AiTurn[] = [{ role: "user", content: question }];
    const show = (text: string) => !signal.aborted && setCode(diagramFrom(text) ?? "");

    setError(null);
    setCode("");
    setStage("drawing");
    try {
      let answer = await askForDiagram(room.id, { messages, context }, signal, show);
      let diagram = diagramFrom(answer);
      setStage("checking");
      let problem = await check(diagram, signal);
      if (problem && !signal.aborted) {
        // Once: a model that can't fix it the first time rarely does the second.
        setStage("fixing");
        const again: AiTurn[] = [...messages, { role: "assistant", content: (answer || "(nothing)").slice(0, AI_LIMITS.messageChars) }, { role: "user", content: repairQuestion(problem === "none" ? null : problem) }];
        answer = await askForDiagram(room.id, { messages: again, context }, signal, show);
        diagram = diagramFrom(answer) ?? diagram;
        problem = await check(diagram, signal);
      }
      if (signal.aborted) return;
      setCode(diagram ?? "");
      setStage(diagram ? "done" : "ask");
      if (problem) setError(diagram ? "It still doesn't draw. Fix the code below, or ask again." : "The AI didn't answer with a diagram. Try saying it another way.");
    } catch (failure) {
      if (signal.aborted) return;
      setStage("ask");
      setError(failure instanceof TypeError ? "Couldn't reach the server. Check your connection and try again." : failure instanceof Error ? failure.message : "The AI request failed. Try again.");
    }
  };

  const stop = () => {
    abort.current?.abort();
    setStage("ask");
  };

  const save = () => {
    const name = words.trim() && source === "words" ? words : ((source === "selection" ? activeFile : file)?.name.replace(/\.[^.]+$/, "") ?? "diagram");
    const path = diagramPath(name, (candidate) => Boolean(findByPath(doc, candidate)));
    createFileAtPath(doc, path, `${code.trim()}\n`, me.user.id);
    onClose();
    openRoomFile(path, { startLine: 1, startColumn: 1, endLine: 1, endColumn: 1 });
    useEditorUi.getState().setFilePreview("side");
    toast.success(`Saved as ${path}`);
  };

  const showLine = (line: number) => {
    const box = codeBox.current;
    if (!box) return;
    const before = code.split("\n").slice(0, line - 1).join("\n").length + (line > 1 ? 1 : 0);
    box.focus();
    box.setSelectionRange(before, before + (code.split("\n")[line - 1]?.length ?? 0));
  };

  const choices: Array<{ value: Source; label: string }> = [
    ...(selection ? [{ value: "selection" as const, label: `The selected code (${selection.startLine === selection.endLine ? `line ${selection.startLine}` : `lines ${selection.startLine}-${selection.endLine}`})` }] : []),
    ...(file ? [{ value: "file" as const, label: `The open file (${file.name})` }] : []),
    { value: "words", label: "Something I describe" },
  ];

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Draw a diagram with the AI</DialogTitle>
          <DialogDescription>It becomes a Mermaid file in the room, which everyone can see and edit.</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (ready) void draw();
          }}
        >
          <RadioGroup aria-label="Draw from" className="flex flex-wrap gap-x-5 gap-y-2" value={source} disabled={busy} onValueChange={(value) => setSource(value as Source)}>
            {choices.map((choice) => (
              <div key={choice.value} className="flex items-center gap-2">
                <RadioGroupItem id={`${id}-from-${choice.value}`} value={choice.value} />
                <Label htmlFor={`${id}-from-${choice.value}`} className="font-normal">
                  {choice.label}
                </Label>
              </div>
            ))}
          </RadioGroup>
          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-words`}>{source === "words" ? "What to draw" : "Anything to add (optional)"}</Label>
            <Textarea
              id={`${id}-words`}
              className="max-h-40"
              maxLength={4000}
              disabled={busy}
              value={words}
              placeholder={source === "words" ? "How an order goes from the cart to being delivered" : "As a sequence diagram, only the error handling"}
              onChange={(event) => setWords(event.target.value)}
            />
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {busy ? (
              // Its own element (key): if Stop turned into Draw under the pointer, that same click would submit the form and draw again.
              <Button key="stop" type="button" size="sm" variant="outline" onClick={stop}>
                <Square /> Stop
              </Button>
            ) : (
              <Button key="draw" type="submit" size="sm" variant={stage === "done" ? "outline" : "default"} disabled={!ready}>
                <Workflow /> {stage === "done" ? "Draw again" : "Draw"}
              </Button>
            )}
            <p role="status" className="text-xs text-muted-foreground">
              {STAGE_TEXT[stage] ?? unavailable ?? ""}
            </p>
          </div>
          {error && (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          )}
        </form>
        {stage === "done" ? (
          <div className="grid min-h-0 gap-3">
            <section aria-label="The diagram" className="flex h-80 min-h-0 flex-col overflow-hidden rounded-md border">
              <MermaidPreview text={code} name="diagram.mmd" onShowLine={showLine} />
            </section>
            <div className="grid gap-1.5">
              <Label htmlFor={`${id}-code`}>Its code</Label>
              <Textarea ref={codeBox} id={`${id}-code`} spellCheck={false} className="max-h-48 font-mono text-xs md:text-xs" value={code} onChange={(event) => setCode(event.target.value)} />
            </div>
          </div>
        ) : (
          busy && code && <pre className="max-h-48 overflow-auto rounded-md border bg-chrome p-3 font-mono text-xs">{code}</pre>
        )}
        {stage === "done" && (
          <DialogFooter>
            <Button variant="outline" disabled={!code.trim()} onClick={() => void copyText(code).then((copied) => (copied ? toast.success("Copied") : toast.error("Couldn't copy it.")))}>
              <Copy /> Copy code
            </Button>
            {can("files.edit") && (
              <Button disabled={!code.trim()} onClick={save}>
                <Save /> Save to the room
              </Button>
            )}
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
