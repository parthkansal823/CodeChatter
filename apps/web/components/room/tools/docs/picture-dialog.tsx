/** Choose a picture for a page: one that's in the room, or one from this device, which becomes one of the room's files. */
"use client";

import { ImageIcon, LoaderCircle, Upload } from "lucide-react";
import { useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { blobUrl } from "@/lib/blobs";

import { useDocs } from "./docs-context";
import { addPicture, isPicture, PICTURE_TYPES, PICTURES_FOLDER, takePicture, type PictureFile } from "./pictures";

export function PictureDialog({ onPick, onClose }: { onPick: (picture: PictureFile) => void; onClose: () => void }) {
  const { files, filesDoc, roomId, me } = useDocs();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const pictures = files.filter(isPicture);

  const pick = async (getting: Promise<PictureFile>) => {
    setBusy(true);
    setProblem(null);
    try {
      onPick(await getting);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "The picture couldn't be added. Try again.");
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="gap-3 sm:max-w-md" onCloseAutoFocus={(event) => event.preventDefault()}>
        <DialogHeader>
          <DialogTitle className="text-base">Add a picture</DialogTitle>
          <DialogDescription>From your device it goes into the room&apos;s {PICTURES_FOLDER} folder, where everyone in the room can see it.</DialogDescription>
        </DialogHeader>
        <input
          ref={input}
          type="file"
          accept={PICTURE_TYPES}
          aria-label="Picture from your device"
          className="sr-only"
          tabIndex={-1}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void pick(addPicture(file, { roomId, filesDoc, userId: me.id }));
          }}
        />
        <Button variant="outline" aria-busy={busy} disabled={busy} onClick={() => input.current?.click()}>
          {busy ? <LoaderCircle className="animate-spin motion-reduce:animate-none" /> : <Upload />} {busy ? "Adding it…" : "Choose from your device"}
        </Button>
        {problem && (
          <p role="alert" className="text-xs text-destructive">
            {problem}
          </p>
        )}
        <Command className="h-auto rounded-md border bg-transparent">
          <CommandInput placeholder="Find a picture in this room" className="h-9 py-0" />
          <CommandList className="max-h-64">
            <CommandEmpty className="py-4 text-center text-xs text-muted-foreground">{pictures.length ? "No picture matches that." : "There are no pictures in this room yet."}</CommandEmpty>
            {pictures.length > 0 && (
              <CommandGroup heading="In this room">
                {pictures.map((file) => (
                  <CommandItem key={file.id} value={file.path} disabled={busy} onSelect={() => void pick(takePicture(file, roomId, filesDoc))}>
                    {file.blob ? (
                      // eslint-disable-next-line @next/next/no-img-element -- the room's own bytes, behind the session cookie
                      <img src={blobUrl(roomId, file.blob.sha256)} alt="" loading="lazy" className="size-6 shrink-0 rounded-sm border object-cover" />
                    ) : (
                      <ImageIcon aria-hidden className="size-4" />
                    )}
                    <span className="truncate">{file.path}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
