/** Choosing other lines for a stop: select them in the editor, then press the button, which says which they are. */
"use client";

import { captureTourStop, placeTourStop, type TourStop, type TreeNode } from "@codechatter/workspace-model";
import { toast } from "sonner";
import type * as Y from "yjs";

import { useSelectionRange } from "@/components/room/tools/ai/use-editor-selection";
import { Button } from "@/components/ui/button";

export function PlaceStop({
  tours,
  files,
  tourId,
  stop,
  activeFile,
  onClose,
}: {
  tours: Y.Doc;
  files: Y.Doc;
  tourId: string;
  stop: TourStop;
  activeFile: TreeNode | null;
  onClose: () => void;
}) {
  const range = useSelectionRange(activeFile?.id ?? null);
  const lines = range && activeFile ? `${activeFile.path}:${range.startLine}${range.endLine === range.startLine ? "" : `–${range.endLine}`}` : null;
  return (
    <div role="group" aria-label={`Other lines for ${stop.title}`} className="grid gap-1.5 rounded-md border border-brand/50 p-2">
      <p role="status" className="text-xs break-words">
        {lines ? `Selected: ${lines}` : "Open the file in the editor and select the lines this stop is about."}
      </p>
      <div className="flex flex-wrap gap-1">
        <Button
          size="xs"
          variant="brand"
          disabled={!lines}
          onClick={() => {
            if (!range || !activeFile) return;
            if (!placeTourStop(tours, files, tourId, stop.id, captureTourStop(files, activeFile.id, range.startLine, range.endLine))) {
              toast.error("Couldn't use these lines. They may have changed, or be too long for a stop. Select them again, or others.");
              return;
            }
            toast.success(`"${stop.title}" is on ${lines} now.`);
            onClose();
          }}
        >
          Put it on these lines
        </Button>
        <Button size="xs" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
