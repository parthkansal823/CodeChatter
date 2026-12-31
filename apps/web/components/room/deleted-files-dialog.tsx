/** Files deleted from the room, for whoever may edit it: put one back where it was, or take it away for good. After a month they go by themselves. */
"use client";

import { binEntries, emptyBin, maps, restore, type BinEntry } from "@codechatter/workspace-model";
import { RotateCcw, Trash2 } from "lucide-react";
import { useCallback, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import type * as Y from "yjs";

import { FileIcon, FolderIcon } from "@/components/room/file-icon";
import { useRoom } from "@/components/room/room-context";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { formatRelativeTime } from "@/lib/format";

/** Rows drawn at once: a program can delete thousands of files. */
const SHOWN = 200;

export function DeletedFilesDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[85dvh] flex-col gap-4 text-[13px] sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Deleted files</DialogTitle>
          <DialogDescription>They can be put back for 30 days. After that they&apos;re gone from here, and only checkpoints in History still have them.</DialogDescription>
        </DialogHeader>
        {open && <DeletedFiles />}
      </DialogContent>
    </Dialog>
  );
}

function useDeleted(doc: Y.Doc): BinEntry[] {
  const version = useRef(0);
  const subscribe = useCallback(
    (onChange: () => void) => {
      const nodes = maps(doc).nodes;
      const handler = () => {
        version.current += 1;
        onChange();
      };
      nodes.observeDeep(handler);
      return () => nodes.unobserveDeep(handler);
    },
    [doc],
  );
  const tick = useSyncExternalStore(subscribe, () => version.current, () => 0);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the tick stands for what's in the document
  return useMemo(() => binEntries(doc), [doc, tick]);
}

const filesOf = (entries: readonly BinEntry[]) => entries.reduce((sum, entry) => sum + (entry.kind === "folder" ? entry.files : 1), 0);
const count = (files: number) => (files === 1 ? "1 file" : `${files} files`);

function DeletedFiles() {
  const { doc } = useRoom();
  const entries = useDeleted(doc);
  const [going, setGoing] = useState<BinEntry[] | null>(null);

  if (entries.length === 0) return <EmptyState size="panel" as="p" icon={Trash2} title="Nothing deleted">A file deleted from the room waits here, in case it&apos;s needed after all.</EmptyState>;
  const single = going?.length === 1 ? going[0]! : null;
  return (
    <>
      <ul aria-label="Deleted files" className="min-h-0 divide-y overflow-y-auto rounded-lg border">
        {entries.slice(0, SHOWN).map((entry) => (
          <li key={entry.id} className="flex min-h-10 items-center gap-2 py-1 pr-1 pl-3">
            {entry.kind === "folder" ? <FolderIcon name={entry.name} /> : <FileIcon name={entry.name} />}
            <span className="min-w-0 flex-1">
              <span className="block truncate" title={entry.folder ? `${entry.folder}/${entry.name}` : entry.name}>
                {entry.name}
              </span>
              <span className="block truncate text-xs text-muted-foreground">
                {[entry.kind === "folder" && count(entry.files), entry.folder && `in ${entry.folder}`, `deleted ${formatRelativeTime(new Date(entry.trashedAt))}`].filter(Boolean).join(" · ")}
              </span>
            </span>
            <Button
              variant="ghost"
              size="sm"
              aria-label={`Put back ${entry.name}`}
              onClick={() => {
                restore(doc, entry.id);
                toast.success(`Put back ${entry.name}`);
              }}
            >
              <RotateCcw /> Put back
            </Button>
            <Button variant="ghost" size="icon-sm" aria-label={`Delete ${entry.name} for good`} title="Delete for good" onClick={() => setGoing([entry])}>
              <Trash2 />
            </Button>
          </li>
        ))}
      </ul>
      <div className="flex items-center gap-3">
        <p className="min-w-0 flex-1 text-xs text-muted-foreground">{entries.length > SHOWN && `The latest ${SHOWN} of ${entries.length}.`}</p>
        <Button size="sm" variant="outline" onClick={() => setGoing(entries)}>
          <Trash2 /> Delete all for good
        </Button>
      </div>
      <AlertDialog open={going !== null} onOpenChange={(value) => !value && setGoing(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{single ? `Delete ${single.name} for good?` : `Delete ${count(filesOf(going ?? []))} for good?`}</AlertDialogTitle>
            <AlertDialogDescription>
              {single?.kind === "folder" ? "The folder and everything in it go" : single ? "It goes" : "Everything in this list goes"} for everyone in the room. Checkpoints made while {single ? "it was" : "they were"} there still have {single ? "it" : "them"}, in History.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel size="sm">Cancel</AlertDialogCancel>
            <AlertDialogAction
              size="sm"
              variant="destructive"
              onClick={() => {
                if (going) emptyBin(doc, { ids: going.map((entry) => entry.id) });
                setGoing(null);
              }}
            >
              Delete for good
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
