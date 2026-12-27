"use client";

import { KeyRound } from "lucide-react";

import { openRoomFile } from "@/components/room/editor/editor-opener";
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

import type { FileSecrets } from "./room-secrets";

/** Before a room with keys in it is made public: which files they're in, each opening at the first one. */
export function GoPublicDialog({ secrets, onClose, onGoAhead }: { secrets: FileSecrets[] | null; onClose: () => void; onGoAhead: () => void }) {
  const files = secrets ?? [];
  return (
    <AlertDialog open={files.length > 0} onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>This room has secrets in it</AlertDialogTitle>
          <AlertDialogDescription>
            Once it’s public, anyone signed in can read every file, the History and the chat. Taking a key out of a file leaves it in the
            History, so make a new one for anything real.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <ul aria-label="Files with secrets" className="grid max-h-56 gap-0.5 overflow-y-auto rounded-md border p-1 text-xs">
          {files.slice(0, 50).map((file) => (
            <li key={file.path}>
              <button
                type="button"
                onClick={() => {
                  openRoomFile(file.path, { startLine: file.line, startColumn: 1, endLine: file.line, endColumn: 1 });
                  onClose();
                }}
                className="flex w-full items-start gap-1.5 rounded-sm px-1.5 py-1 text-left hover:bg-accent"
              >
                <KeyRound className="mt-0.5 size-3.5 shrink-0 text-warning" aria-hidden />
                <span className="grid min-w-0 gap-0.5">
                  <span className="truncate font-mono">{file.path}</span>
                  <span className="text-muted-foreground [overflow-wrap:anywhere]">
                    {file.what.slice(0, 4).join(", ")}
                    {file.what.length > 4 && ` and ${file.what.length - 4} more`}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
        {files.length > 50 && <p className="text-xs text-muted-foreground">And {files.length - 50} more files.</p>}
        <AlertDialogFooter>
          <AlertDialogCancel>Keep it private</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={onGoAhead}>
            Make it public anyway
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
