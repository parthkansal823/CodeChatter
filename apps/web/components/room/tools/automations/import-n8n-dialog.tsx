"use client";

/** Import from n8n: a workflow's JSON pasted or chosen as a file, what it becomes said before anything's made, then a new flow from it (import-n8n.ts). */
import { FileUp } from "lucide-react";
import { useMemo, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";

import { importN8n, type ImportNote } from "./import-n8n";
import type { Flow } from "./model";

const MOST_BYTES = 2 * 1024 * 1024;

export function ImportN8nDialog({ open, onOpenChange, pieces, onAdd }: { open: boolean; onOpenChange: (open: boolean) => void; pieces: Record<string, { version?: string }>; onAdd: (flow: Flow) => void }) {
  const [text, setText] = useState("");
  const [problem, setProblem] = useState("");
  const file = useRef<HTMLInputElement>(null);
  const result = useMemo(() => (text.trim() ? importN8n(text, { pieces }) : null), [text, pieces]);
  const close = (next: boolean) => {
    onOpenChange(next);
    if (!next) {
      setText("");
      setProblem("");
    }
  };
  const choose = async (chosen: File | undefined) => {
    if (!chosen) return;
    if (chosen.size > MOST_BYTES) {
      setProblem(`${chosen.name} is more than 2 MB, which is more than a workflow should be.`);
      return;
    }
    setProblem("");
    setText(await chosen.text());
  };
  const changed = result && !("error" in result) ? result.notes.filter((note) => note.kind === "changed") : [];
  const leftOut = result && !("error" in result) ? result.notes.filter((note) => note.kind === "left out") : [];

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-h-[85vh] overflow-y-auto text-xs sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Import from n8n</DialogTitle>
          <DialogDescription>Paste a workflow&apos;s JSON (Download in n8n, or nodes copied from its editor), or choose its file. You&apos;ll see what it becomes before anything is made.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-2">
          <Textarea aria-label="The n8n workflow's JSON" className="h-40 resize-y font-mono text-xs" spellCheck={false} placeholder='{"name": "…", "nodes": [ … ], "connections": { … }}' value={text} onChange={(event) => setText(event.target.value)} />
          <div className="flex items-center gap-2">
            <Button size="xs" variant="outline" onClick={() => file.current?.click()}>
              <FileUp /> Choose a file…
            </Button>
            <input ref={file} type="file" accept=".json,application/json" className="hidden" aria-hidden tabIndex={-1} onChange={(event) => void choose(event.target.files?.[0]).finally(() => (event.target.value = ""))} />
            {problem && (
              <p role="alert" className="text-destructive">
                {problem}
              </p>
            )}
          </div>
          {result && "error" in result && (
            <p role="alert" className="text-destructive">
              {result.error}
            </p>
          )}
          {result && !("error" in result) && (
            <section aria-label="What it becomes" className="grid gap-2 rounded-md border p-2">
              <p>
                <span className="font-medium">{result.name}</span>: {result.converted} of {result.nodes} {result.nodes === 1 ? "node" : "nodes"} made into steps
                {leftOut.length === 0 ? ", with nothing left to do by hand." : "."}
              </p>
              <Notes title="To do by hand" notes={leftOut} />
              <Notes title="Changed on the way" notes={changed} />
              <p className="text-muted-foreground">Each of these is noted on its step too. Nothing runs until you run it or turn it on.</p>
            </section>
          )}
        </div>
        <DialogFooter>
          <Button size="xs" variant="ghost" onClick={() => close(false)}>
            Cancel
          </Button>
          <Button
            size="xs"
            disabled={!result || "error" in result}
            onClick={() => {
              if (!result || "error" in result) return;
              onAdd(result.flow);
              close(false);
            }}
          >
            Add the automation
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Notes({ title, notes }: { title: string; notes: ImportNote[] }) {
  if (!notes.length) return null;
  return (
    <div className="grid gap-1">
      <h3 className="font-medium">
        {title} ({notes.length})
      </h3>
      <ul className="grid max-h-48 list-disc gap-0.5 overflow-y-auto pl-4">
        {notes.map((note, index) => (
          <li key={index}>
            {note.node && <span className="font-medium">{note.node}: </span>}
            {note.text}
          </li>
        ))}
      </ul>
    </div>
  );
}
