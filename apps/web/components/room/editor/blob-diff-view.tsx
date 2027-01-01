"use client";

import { blobView, type BlobRef } from "@codechatter/contracts";
import { X } from "lucide-react";
import type { ReactNode } from "react";

import { useRoom } from "@/components/room/room-context";
import { Button } from "@/components/ui/button";
import { blobUrl, formatBytes } from "@/lib/blobs";

/** One side of the comparison: a binary file, a text one, or nothing there. */
export type BlobSide = BlobRef | "text" | null;

/** A binary file as it was somewhere else (GitHub's copy, a checkpoint) and as it is now: what each is, and pictures side by side. */
export function BlobDiffView({ title, beforeLabel, before, now, onClose }: { title: ReactNode; beforeLabel: string; before: BlobSide; now: BlobSide; onClose: () => void }) {
  return (
    <section aria-label="Comparison" className="flex h-full min-h-0 flex-col bg-background">
      <div className="flex h-8 shrink-0 items-center gap-2 border-b bg-chrome pr-1 pl-3 text-xs">
        <span className="truncate text-muted-foreground">{title}</span>
        <Button variant="ghost" size="icon-xs" aria-label="Close the comparison" className="ml-auto" onClick={onClose}>
          <X />
        </Button>
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-2 divide-x overflow-auto">
        <Side label={beforeLabel} side={before} />
        <Side label="Now" side={now} />
      </div>
    </section>
  );
}

function Side({ label, side }: { label: string; side: BlobSide }) {
  const { room } = useRoom();
  return (
    <div className="flex min-h-0 flex-col gap-2 p-3">
      <span className="text-xs font-medium">{label}</span>
      {side === null ? (
        <p className="text-xs text-muted-foreground">The file wasn&apos;t there.</p>
      ) : side === "text" ? (
        <p className="text-xs text-muted-foreground">A text file.</p>
      ) : (
        <>
          <p className="text-xs text-muted-foreground">
            {side.type} · {formatBytes(side.size)}
          </p>
          {blobView(side.type) === "image" && (
            <div className="grid flex-1 place-items-center rounded-sm bg-muted/40 p-2">
              {/* eslint-disable-next-line @next/next/no-img-element -- a room file from the API */}
              <img src={blobUrl(room.id, side.sha256)} alt={label} className="max-h-full max-w-full object-contain" />
            </div>
          )}
        </>
      )}
    </div>
  );
}
