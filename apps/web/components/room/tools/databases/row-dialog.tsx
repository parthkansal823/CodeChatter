/** One row, whole: every column with its type and full value, to read, change, or fill in for a new row. A MongoDB document is edited as JSON, a Redis text as itself. */
"use client";

import { isCutCell, type TableColumn } from "@codechatter/contracts";
import { KeyRound, Link2, Loader2 } from "lucide-react";
import { useId, useState, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

export type RowValues = Record<string, string | null>;

type Props = {
  /** "Edit a row of pets". */
  title: string;
  columns: TableColumn[];
  /** The row as it is; null when this one is new. */
  row: RowValues | null;
  /** Which field to start in. */
  start?: string | undefined;
  /** False: a view or a viewer, so only to read. */
  editable: boolean;
  /** Only what changed is given. Resolves to why it wasn't saved, or null. */
  onSave: (values: RowValues) => Promise<string | null>;
  onClose: () => void;
};

/** What an empty field of a new row will become. */
function ifLeft(column: TableColumn): string {
  if (column.auto) return "Filled in by the database";
  if (column.default !== undefined) return `Left empty: ${column.default}`;
  return column.nullable ? "Left empty: NULL" : "Needed";
}

const isLong = (column: TableColumn, value: string | null | undefined) => (value && (value.length > 60 || value.includes("\n"))) || /json|xml/i.test(column.type);

export function RowDialog({ title, columns, row, start, editable, onSave, onClose }: Props) {
  const id = useId();
  const [draft, setDraft] = useState<RowValues>({});
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const changed = Object.keys(draft).filter((name) => (row ? draft[name] !== row[name] : draft[name] !== ""));

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (saving || !editable) return;
    if (row && changed.length === 0) return onClose();
    setSaving(true);
    setProblem(null);
    const failed = await onSave(Object.fromEntries(changed.map((name) => [name, draft[name]!])));
    setSaving(false);
    if (failed) setProblem(failed);
    else onClose();
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-h-[85vh] flex-col sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{!editable ? "Every value of this row." : row ? "Only what you change is saved." : "Leave a field empty for its default."}</DialogDescription>
        </DialogHeader>
        <form id={id} onSubmit={(event) => void save(event)} className="-mx-1 grid min-h-0 flex-1 gap-3 overflow-y-auto px-1 py-1">
          {columns.map((column) => {
            const field = `${id}-${column.name}`;
            const before = row?.[column.name];
            const value = column.name in draft ? draft[column.name]! : (before ?? null);
            const cut = typeof before === "string" && isCutCell(before);
            const locked = !editable || cut;
            const props = {
              id: field,
              value: value ?? "",
              readOnly: locked,
              autoFocus: start === column.name,
              spellCheck: false,
              placeholder: value === null && (row || column.name in draft) ? "NULL" : row ? "" : ifLeft(column),
              className: "font-mono text-xs",
              "aria-describedby": `${field}-type`,
            };
            const type = (text: string) => setDraft((d) => ({ ...d, [column.name]: text }));
            return (
              <div key={column.name} className="grid gap-1">
                <div className="flex items-center gap-1.5">
                  <Label htmlFor={field} className="font-mono text-xs">
                    {column.name}
                  </Label>
                  {column.key && <KeyRound aria-label="Primary key" className="size-3 text-tone-amber" />}
                  {column.references && <Link2 aria-hidden className="size-3 text-tone-blue" />}
                  <span id={`${field}-type`} className="truncate text-xs text-muted-foreground">
                    {column.type}
                    {column.references && `, from ${column.references.table}.${column.references.column}`}
                    {cut && ". Too long to change here: use a query."}
                  </span>
                  {editable && column.nullable && !cut && (
                    <Button
                      type="button"
                      size="xs"
                      variant={value === null && (row || column.name in draft) ? "secondary" : "ghost"}
                      aria-pressed={value === null && (Boolean(row) || column.name in draft)}
                      aria-label={`Set ${column.name} to NULL`}
                      className="ml-auto h-5 text-muted-foreground"
                      onClick={() => setDraft((d) => ({ ...d, [column.name]: null }))}
                    >
                      NULL
                    </Button>
                  )}
                </div>
                {isLong(column, before) ? <Textarea {...props} rows={6} onChange={(e) => type(e.target.value)} /> : <Input {...props} onChange={(e) => type(e.target.value)} />}
              </div>
            );
          })}
        </form>
        {problem && (
          <p role="alert" className="text-xs text-destructive">
            {problem}
          </p>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {editable ? "Cancel" : "Close"}
          </Button>
          {editable && (
            <Button type="submit" form={id} disabled={saving}>
              {saving && <Loader2 className="animate-spin" />} {row ? "Save" : "Add row"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** One text to edit whole: a document as JSON, or a Redis value. */
export function TextDialog({ title, note, initial, save: label, onSave, onClose }: { title: string; note: string; initial: string; save: string; onSave: (text: string) => Promise<string | null>; onClose: () => void }) {
  const [text, setText] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const save = async () => {
    setSaving(true);
    setProblem(null);
    const failed = await onSave(text);
    setSaving(false);
    if (failed) setProblem(failed);
    else onClose();
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-h-[85vh] flex-col sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{note}</DialogDescription>
        </DialogHeader>
        <Textarea aria-label={title} autoFocus spellCheck={false} value={text} rows={16} className="min-h-0 flex-1 font-mono text-xs" onChange={(e) => setText(e.target.value)} />
        {problem && (
          <p role="alert" className="text-xs text-destructive">
            {problem}
          </p>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={saving} onClick={() => void save()}>
            {saving && <Loader2 className="animate-spin" />} {label}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
