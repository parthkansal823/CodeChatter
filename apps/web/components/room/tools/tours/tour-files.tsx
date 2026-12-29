/** Tours in and out as .tour files, which VS Code's CodeTour extension reads and writes. */
"use client";

import { importTourFile, MAX_TOUR_FILE_BYTES, tourFile, type Tour } from "@codechatter/workspace-model";
import { Download, Upload } from "lucide-react";
import { useRef } from "react";
import { toast } from "sonner";
import type * as Y from "yjs";

import { downloadText } from "@/components/interviews/format";
import { Button } from "@/components/ui/button";

const many = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`;

export function DownloadTour({ files, tour }: { files: Y.Doc; tour: Tour }) {
  return (
    <Button
      size="xs"
      variant="ghost"
      aria-label="Download tour"
      disabled={!tour.stops.length}
      // Windows can't hold these in a file's name.
      onClick={() => downloadText(`${tour.title.replace(/[\\/:*?"<>|\p{Cc}]+/gu, "-")}.tour`, tourFile(files, tour), "application/json")}
    >
      <Download />
      Download
    </Button>
  );
}

export function ImportTour({ tours, files, userId, disabled, onImported }: { tours: Y.Doc; files: Y.Doc; userId: string; disabled: boolean; onImported: (tourId: string) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const read = async (file: File) => {
    // Read no more than a tour can be: the browser would hold the whole file.
    const content = await file.slice(0, MAX_TOUR_FILE_BYTES + 1).text().catch(() => null);
    if (content === null) {
      toast.error("This file couldn't be read.");
      return;
    }
    const result = importTourFile(tours, files, content, { createdBy: userId, fileName: file.name });
    if ("error" in result) {
      toast.error(result.error);
      return;
    }
    onImported(result.tourId);
    const left = result.left ? ` ${many(result.left, "step")} past the ${result.stops} a tour can have were left out.` : "";
    if (result.unplaced) toast.warning(`"${result.title}" is in, with ${many(result.stops, "stop")}.`, { description: `${many(result.unplaced, "stop")} ${result.unplaced === 1 ? "has" : "have"} no lines in this room yet: use Other lines to put ${result.unplaced === 1 ? "it" : "them"} on some.${left}` });
    else toast.success(`"${result.title}" is in, with ${many(result.stops, "stop")}.${left}`);
  };
  return (
    <>
      <Button size="sm" variant="outline" disabled={disabled} onClick={() => input.current?.click()}>
        <Upload />
        Import
      </Button>
      <input
        ref={input}
        type="file"
        accept=".tour,.json,application/json"
        aria-label="A .tour file to import"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          // The same file can be chosen again after a mistake.
          event.target.value = "";
          if (file) void read(file);
        }}
      />
    </>
  );
}
