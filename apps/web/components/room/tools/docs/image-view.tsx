/** A picture on a page: one of the room's files, with what it shows and its width beneath it for editors while it's selected. */
"use client";

import { NodeViewWrapper, useEditorState, type ReactNodeViewProps } from "@tiptap/react";
import { ImageOff, Loader2, Replace, Trash2 } from "lucide-react";
import { useState } from "react";
import { pageImage } from "@codechatter/workspace-model/docs/images";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

import { useComing } from "./copied-pictures";
import { useDocs } from "./docs-context";
import { usePictureSource, type PictureFile } from "./pictures";

/** Asks the person for a picture; the answer comes when they've chosen one. */
export type ChoosePicture = (done: (picture: PictureFile) => void) => void;

const WIDTHS: Array<[value: number | null, label: string]> = [[25, "25%"], [50, "50%"], [75, "75%"], [null, "Full"]];

export function ImageView({ editor, node, getPos, selected, deleteNode, choose }: ReactNodeViewProps & { choose: ChoosePicture | null }) {
  const { files, filesDoc, roomId } = useDocs();
  const image = pageImage(node.attrs);
  const { src, name } = usePictureSource(image, files, filesDoc, roomId);
  const editable = useEditorState({ editor, selector: ({ editor: e }) => e.isEditable });
  // What wouldn't load: another file, after Replace or once one from another room has come, gets its own try, though its address can be the same.
  const [broken, setBroken] = useState<string | null>(null);
  const shown = `${image.fileId} ${src}`;
  const coming = useComing(image);

  /** One attribute at a time, so the picture stays selected and two people can change different ones. */
  const set = (attrs: Record<string, unknown>) => {
    const pos = getPos();
    if (pos === undefined) return;
    const transaction = editor.state.tr;
    for (const [key, value] of Object.entries(attrs)) transaction.setNodeAttribute(pos, key, value);
    editor.view.dispatch(transaction);
  };

  return (
    <NodeViewWrapper as="figure" className={cn("cc-picture", selected && editable && "is-selected")}>
      {coming ? (
        <div role="status" className="flex items-center gap-2 rounded-md border border-dashed px-3 py-4 text-xs text-muted-foreground">
          <Loader2 aria-hidden className="size-4 shrink-0 animate-spin" />
          Bringing {name} from its room…
        </div>
      ) : src && broken !== shown ? (
        // eslint-disable-next-line @next/next/no-img-element -- the room's own bytes, behind the session cookie
        <img key={shown} src={src} alt={image.alt || name} draggable={false} onError={() => setBroken(shown)} style={{ width: image.width ? `${image.width}%` : undefined }} />
      ) : (
        <div role="img" aria-label={`${image.alt || name}: this picture isn't in the room any more`} className="flex items-center gap-2 rounded-md border border-dashed px-3 py-4 text-xs text-muted-foreground">
          <ImageOff aria-hidden className="size-4 shrink-0" />
          <span>
            {image.alt || name} <span className="block">This picture isn&apos;t in the room any more.</span>
          </span>
        </div>
      )}
      {selected && editable && (
        <div role="group" aria-label="Picture" contentEditable={false} className="mt-1.5 flex flex-wrap items-center gap-1.5 rounded-md border bg-panel p-1.5 text-xs">
          <Input
            aria-label="What the picture shows"
            placeholder="What it shows, for people who can't see it"
            value={image.alt}
            maxLength={1000}
            onChange={(event) => set({ alt: event.target.value })}
            onKeyDown={(event) => {
              if (event.key !== "Enter" && event.key !== "Escape") return;
              event.preventDefault();
              editor.commands.focus();
            }}
            className="h-7 min-w-40 flex-1 text-xs max-sm:h-10 md:text-xs"
          />
          <div role="group" aria-label="Width" className="flex">
            {WIDTHS.map(([width, label]) => (
              <Button key={label} size="xs" variant={image.width === width ? "secondary" : "ghost"} aria-pressed={image.width === width} onClick={() => set({ width })} className="max-sm:h-10">
                {label}
              </Button>
            ))}
          </div>
          {choose && (
            <Button size="xs" variant="ghost" onClick={() => choose((picture) => set(picture))} className="max-sm:h-10">
              <Replace /> Replace
            </Button>
          )}
          <Button size="icon-xs" variant="ghost" aria-label="Remove picture" onClick={() => deleteNode()} className="max-sm:size-10">
            <Trash2 />
          </Button>
        </div>
      )}
    </NodeViewWrapper>
  );
}
