/** A formula in a line of text. Editors click it, or press Enter on it, to change what it says. */
"use client";

import { NodeViewWrapper, useEditorState, type ReactNodeViewProps } from "@tiptap/react";
import { useState } from "react";

import { Maths } from "@/components/maths/maths";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { cn } from "@/lib/utils";


export function InlineMathView({ editor, node, updateAttributes, deleteNode, selected }: ReactNodeViewProps) {
  const tex = typeof node.attrs.tex === "string" ? node.attrs.tex : "";
  const editable = useEditorState({ editor, selector: ({ editor: e }) => e.isEditable });
  const [draft, setDraft] = useState<string | null>(null);
  const open = draft !== null && editable;
  const close = () => {
    setDraft(null);
    editor.commands.focus();
  };
  const save = () => {
    const next = draft?.replace(/\s+/g, " ").trim() ?? "";
    if (!next) deleteNode();
    else if (next !== tex) updateAttributes({ tex: next });
    close();
  };
  return (
    <NodeViewWrapper as="span">
      <Popover open={open} onOpenChange={(on) => !on && close()}>
        <PopoverAnchor asChild>
          <span
            role={editable ? "button" : undefined}
            aria-label={editable ? `Formula ${tex}. Press Enter to change it.` : undefined}
            title={editable ? "Change this formula" : undefined}
            onClick={editable ? () => setDraft(tex) : undefined}
            className={cn("rounded-[3px]", editable && "cursor-pointer hover:bg-accent", selected && editable && "bg-accent")}
          >
            <Maths tex={tex} />
          </span>
        </PopoverAnchor>
        <PopoverContent align="start" className="w-80 p-2">
          <form
            className="grid gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              save();
            }}
          >
            <Input autoFocus aria-label="Formula in LaTeX" value={draft ?? ""} onChange={(event) => setDraft(event.target.value)} className="h-7 font-mono text-xs md:text-xs" />
            {draft?.trim() && <div className="min-h-6 overflow-x-auto text-sm"><Maths tex={draft} explain /></div>}
            <div className="flex justify-end gap-1.5">
              <Button type="button" size="xs" variant="ghost" onClick={close}>
                Cancel
              </Button>
              <Button type="submit" size="xs">
                Save
              </Button>
            </div>
          </form>
        </PopoverContent>
      </Popover>
    </NodeViewWrapper>
  );
}
