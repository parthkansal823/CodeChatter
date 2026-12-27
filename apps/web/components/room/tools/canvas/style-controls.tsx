/** Link selected shapes to design styles, make a style from their current appearance, or detach without changing the appearance. */
"use client";

import { Link2, Unlink } from "lucide-react";
import { useId, useState, useSyncExternalStore } from "react";
import type { Shape } from "@codechatter/workspace-model/canvas/shape";
import type { SharedStyle, StyleSlot } from "@codechatter/workspace-model/canvas/styles";

import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

import type { Editor } from "./editor";
import { Swatch } from "./fields";
import { useEditor } from "./hooks";

/** The catalog snapshot is stable until a document change, like the shape store snapshots. */
export function useStyles(editor: Editor): ReadonlyMap<string, SharedStyle> {
  const get = () => editor.store.styles();
  return useSyncExternalStore(editor.store.subscribeAny, get, get);
}

const LABELS: Record<StyleSlot, string> = { fillStyle: "Fill", strokeStyle: "Stroke", textStyle: "Text" };

/** These controls only appear in Design's properties panel, leaving the Whiteboard's local controls intact. */
export function StyleControl({ slot, shapes, ids, disabled }: { slot: StyleSlot; shapes: Shape[]; ids: string[]; disabled: boolean }) {
  const editor = useEditor();
  const styles = useStyles(editor);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const inputId = useId();
  const label = LABELS[slot];
  const property = label.toLowerCase();
  const kind = slot === "textStyle" ? "text" : "colour";
  const available = [...styles.values()].filter((style) => style.kind === kind).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const linked = shapes.some((shape) => !!shape[slot]);
  const first = shapes[0]?.[slot];
  const common = shapes.every((shape) => shape[slot] === first) ? first : null;
  const current = common ? styles.get(common) : undefined;

  return (
    <div className="grid gap-1.5">
      {linked && (
        <div className="flex min-w-0 items-center gap-2 text-sm" data-linked-style={current?.id ?? "mixed"}>
          {current?.kind === "colour" ? <Swatch color={current.value} /> : <Link2 aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />}
          <span className="min-w-0 truncate" title={current?.name}>
            {label} style: {current?.name ?? "Mixed styles"}
          </span>
        </div>
      )}
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button variant="outline" size="sm" aria-label={`${label} styles`} disabled={disabled} className="h-7 justify-start">
            <Link2 /> Styles
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" aria-label={`${label} styles`} className="w-64 space-y-3 p-3" onKeyDown={(event) => event.stopPropagation()}>
          <h4 className="text-xs font-medium">{label} styles</h4>
          <div role="group" aria-label={`${label} available styles`} className="grid max-h-48 gap-1 overflow-y-auto">
            {available.length === 0 && <p className="text-xs text-muted-foreground">No {kind} styles yet.</p>}
            {available.map((style) => (
              <Button
                key={style.id}
                variant="ghost"
                size="sm"
                className="h-7 justify-start"
                aria-label={`Apply ${property} style ${style.name}`}
                aria-pressed={common === style.id}
                disabled={disabled}
                onClick={() => { editor.applyStyle(ids, slot, style.id); setOpen(false); }}
              >
                {style.kind === "colour" && <Swatch color={style.value} />}
                <span className="truncate">{style.name}</span>
              </Button>
            ))}
          </div>
          <form
            className="grid gap-2 border-t pt-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (disabled || !name.trim()) return;
              editor.makeStyle(ids, slot, name.trim());
              setName("");
              setOpen(false);
            }}
          >
            <label htmlFor={inputId} className="text-xs text-muted-foreground">Name</label>
            <input
              id={inputId}
              aria-label={`${label} style name`}
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={120}
              disabled={disabled}
              className="h-7 min-w-0 rounded-md border border-input bg-background px-2 text-sm outline-none focus-visible:border-ring disabled:opacity-50"
            />
            <Button type="submit" variant="outline" size="sm" disabled={disabled || !name.trim()}>Make a style</Button>
            <p className="text-xs text-muted-foreground">Uses the first selected shape&apos;s current {kind === "colour" ? "colour" : "text settings"}.</p>
          </form>
          {linked && (
            <Button
              variant="ghost"
              size="sm"
              disabled={disabled}
              aria-label={`Detach ${property} style`}
              onClick={() => { editor.detachStyle(ids, slot); setOpen(false); }}
            >
              <Unlink /> Detach
            </Button>
          )}
        </PopoverContent>
      </Popover>
    </div>
  );
}
