"use client";

import { isNotebookName, type TreeNode } from "@codechatter/workspace-model";
import { Globe2, Loader2, Play, Square } from "lucide-react";

import { useRoom } from "@/components/room/room-context";
import { useRun } from "@/components/room/run-context";
import { useCanRun } from "@/components/room/setup/room-config";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

/** Run (orange, the one brand-coloured action in the room) and Stop while something runs. */
export function RunButton({ file, onRun, onPreview }: { file: TreeNode | null; onRun: () => void; onPreview: () => void }) {
  const { can, doc } = useRoom();
  const run = useRun();
  // For a web page, "run" means preview it (works for viewers too: nothing executes on the server).
  const known = useCanRun(doc, file);
  if (file && /\.html?$/i.test(file.name)) {
    return (
      <Button size="sm" variant="brand" onClick={onPreview}>
        <Globe2 /> Preview
      </Button>
    );
  }
  if (!can("code.run")) return null;
  // A notebook's Run is Run all, in its kernel (its own Interrupt is in the notebook's toolbar).
  const notebook = Boolean(file && isNotebookName(file.name));
  // Anything else can run too, once someone says how.
  const runnable = notebook || known || Boolean(file && !file.blob && can("files.edit"));

  return (
    <div className="flex items-center gap-1">
      {run.running && (
        <Button size="sm" variant="outline" onClick={() => void run.stop()}>
          <Square className="fill-current" /> <span className="max-sm:sr-only">Stop</span>
        </Button>
      )}
      <Tooltip>
        <TooltipTrigger asChild>
          {/* The span keeps the tooltip working while the button is disabled. */}
          <span tabIndex={runnable ? -1 : 0} className={cn(run.running && "max-sm:hidden")}>
            <Button size="sm" variant="brand" disabled={!runnable || run.starting} onClick={onRun}>
              {run.starting ? <Loader2 className="animate-spin" /> : <Play className="fill-current" />}
              {notebook ? "Run all" : run.running ? "Run again" : "Run"}
            </Button>
          </span>
        </TooltipTrigger>
        <TooltipContent>
          {runnable ? (
            <span className="flex items-center gap-2">
              {notebook ? `Run every cell in ${file!.name}` : known ? `Run ${file!.name}` : `Say how to run ${file!.name}`} <Kbd>Ctrl Enter</Kbd>
            </span>
          ) : (
            "Open a file in any language or a notebook to run it, or an HTML file to preview it"
          )}
        </TooltipContent>
      </Tooltip>
    </div>
  );
}
