/** The design's shared style catalog: edit named colours and text settings once, see usage, or delete while preserving shape values. */
"use client";

import { Trash2 } from "lucide-react";
import type { SharedStyle } from "@codechatter/workspace-model/canvas/styles";

import { Button } from "@/components/ui/button";

import { ColorField, Field, NumberField, TextField } from "./fields";
import { useAllShapes, useAtom, useEditor } from "./hooks";
import { useStyles } from "./style-controls";

/** Design owns this panel; Whiteboard keeps its simpler per-shape controls. */
export function StylesPanel() {
  const editor = useEditor();
  const styles = useStyles(editor);
  const shapes = useAllShapes(editor);
  const readOnly = useAtom(editor.readOnly);
  const ordered = [...styles.values()].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const count = (style: SharedStyle) => [...shapes.values()].filter((shape) =>
    style.kind === "text" ? shape.textStyle === style.id : shape.fillStyle === style.id || shape.strokeStyle === style.id,
  ).length;

  return (
    <aside aria-label="Styles" className="flex max-h-[45%] w-56 shrink-0 flex-col border-t border-r bg-panel">
      <div className="flex h-9 shrink-0 items-center border-b px-3">
        <h2 className="text-xs font-medium">Styles</h2>
      </div>
      <div className="min-h-0 overflow-y-auto">
        {ordered.length === 0 ? (
          <p className="px-3 py-3 text-xs text-muted-foreground">Select a shape, then make a style in Fill, Stroke or Text.</p>
        ) : (
          <ul aria-label="Design styles" className="divide-y">
            {ordered.map((style) => {
              const usage = count(style);
              return (
                <li key={style.id} data-style-id={style.id} className="p-3">
                  <fieldset disabled={readOnly} className="m-0 grid min-w-0 gap-2 border-0 p-0">
                    <legend className="sr-only">{style.name} style</legend>
                    <div className="flex items-center gap-1">
                      <div className="min-w-0 flex-1">
                        <TextField label={`Style name ${style.name}`} value={style.name} onCommit={(name) => editor.updateStyle(style.id, { name })} disabled={readOnly} />
                      </div>
                      <Button variant="ghost" size="icon-xs" disabled={readOnly} aria-label={`Delete style ${style.name}`} onClick={() => editor.deleteStyle(style.id)}>
                        <Trash2 />
                      </Button>
                    </div>
                    <p className="text-xs text-muted-foreground">{style.kind === "colour" ? "Colour" : "Text"} · {usage} {usage === 1 ? "shape" : "shapes"}</p>
                    {style.kind === "colour" ? (
                      <ColorField label={`Style colour ${style.name}`} value={style.value} onChange={(value) => editor.updateStyle(style.id, { value })} disabled={readOnly} />
                    ) : (
                      <div className="grid gap-2">
                        <Field label="Size (px)">
                          <NumberField label={`Style size ${style.name}`} value={style.value.fontSize} min={4} max={400} disabled={readOnly} onCommit={(fontSize) => editor.updateStyle(style.id, { value: { ...style.value, fontSize } })} />
                        </Field>
                        <Field label="Weight">
                          <NumberField label={`Style weight ${style.name}`} value={style.value.fontWeight} min={1} max={1000} disabled={readOnly} onCommit={(fontWeight) => editor.updateStyle(style.id, { value: { ...style.value, fontWeight } })} />
                        </Field>
                        <Field label="Line height (px)">
                          <NumberField label={`Style line height ${style.name}`} value={style.value.lineHeight} min={1} max={2000} disabled={readOnly} onCommit={(lineHeight) => editor.updateStyle(style.id, { value: { ...style.value, lineHeight } })} />
                        </Field>
                      </div>
                    )}
                  </fieldset>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </aside>
  );
}
