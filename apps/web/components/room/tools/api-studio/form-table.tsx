"use client";

import { baseName, sentTypeForName } from "@codechatter/contracts";
import { FolderOpen, Laptop, Plus, TriangleAlert, Upload, X } from "lucide-react";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";

import { FilePicker } from "@/components/room/editor/file-picker";
import { FileIcon } from "@/components/room/file-icon";
import { useRoomFiles } from "@/components/room/editor/room-files";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

import { CompactSelect } from "./compact-select";
import { pickedFor, roomFileOf } from "./device-files";
import { formatBytes } from "./format";
import { isLiteralSecret, LiteralSecretWarning } from "./key-value-table";
import { addRow, removeRow, updateRow, type FormRow } from "./model";
import { useStudio } from "./studio-context";

/**
 * A multipart form's fields: text, or a file from the room or from your device. The fields are shared like any other rows; a file from a device isn't,
 * only its name (device-files.ts), so everyone else is told to choose their own.
 */
export function FormTable({ ownerId, rows }: { ownerId: string; rows: FormRow[] }) {
  const { doc, canEdit } = useStudio();
  const uid = useId();
  const focusAfterAdd = useRef<string | null>(null);
  const [withTypes, setWithTypes] = useState(false);
  const types = withTypes || rows.some((row) => row.contentType);

  // A field added with the button gets the cursor in its name.
  useEffect(() => {
    if (!focusAfterAdd.current) return;
    document.getElementById(`${uid}-${focusAfterAdd.current}`)?.focus();
    focusAfterAdd.current = null;
  });

  const add = (kind: "text" | "file") => {
    focusAfterAdd.current = addRow(doc, ownerId, "form", { key: "", value: "", enabled: true, ...(kind === "file" && { kind }) });
  };

  return (
    <div className="@container grid gap-2 p-3">
      {rows.length === 0 && <p className="py-1 text-sm text-muted-foreground">No fields. Add text, or a file from this room or your device.</p>}
      {rows.length > 0 && (
        <ul className="grid gap-2 @lg:gap-1" aria-label="Form fields">
          {rows.map((row) => (
            <li key={row.id} className="grid grid-cols-[1.25rem_minmax(0,1fr)_5rem_1.5rem] items-center gap-x-1.5 gap-y-1 @lg:grid-cols-[1.25rem_minmax(0,1fr)_5rem_minmax(0,1.5fr)_1.5rem]">
              <Checkbox checked={row.enabled} disabled={!canEdit} aria-label={`Send ${row.key || "this field"}`} onCheckedChange={(checked) => updateRow(doc, ownerId, "form", row.id, { enabled: checked === true })} />
              <Input
                id={`${uid}-${row.id}`}
                value={row.key}
                readOnly={!canEdit}
                placeholder="Field"
                aria-label="Field of row"
                spellCheck={false}
                autoComplete="off"
                onChange={(event) => updateRow(doc, ownerId, "form", row.id, { key: event.target.value })}
                className="h-7 font-mono text-sm md:text-sm"
              />
              <CompactSelect
                label={`Kind of ${row.key || "field"}`}
                value={row.kind ?? "text"}
                onChange={(kind: "text" | "file") => updateRow(doc, ownerId, "form", row.id, { kind })}
                options={[
                  { id: "text", label: "Text" },
                  { id: "file", label: "File" },
                ]}
                disabled={!canEdit}
              />
              {canEdit ? (
                <Button size="icon-xs" variant="ghost" className="@lg:order-last" aria-label={`Remove ${row.key || "field"}`} onClick={() => removeRow(doc, ownerId, "form", row.id)}>
                  <X />
                </Button>
              ) : (
                <span className="@lg:order-last" />
              )}
              <div className="col-span-3 col-start-2 min-w-0 @lg:col-span-1 @lg:col-start-auto">
                {row.kind === "file" ? (
                  <FileValue ownerId={ownerId} row={row} />
                ) : (
                  <Input
                    value={row.value}
                    readOnly={!canEdit}
                    placeholder="Value"
                    aria-label={`Value of ${row.key || "row"}`}
                    spellCheck={false}
                    autoComplete="off"
                    onChange={(event) => updateRow(doc, ownerId, "form", row.id, { value: event.target.value })}
                    className="h-7 font-mono text-sm md:text-sm"
                  />
                )}
              </div>
              {types && (
                <Input
                  value={row.contentType ?? ""}
                  readOnly={!canEdit}
                  placeholder={`Content-Type: ${row.kind === "file" ? sentTypeForName(row.fileName ?? "") : "none"}`}
                  aria-label={`Content-Type of ${row.key || "field"}`}
                  spellCheck={false}
                  autoComplete="off"
                  onChange={(event) => updateRow(doc, ownerId, "form", row.id, { contentType: event.target.value })}
                  className="order-last col-span-3 col-start-2 h-7 font-mono text-xs md:text-xs @lg:col-span-1 @lg:col-start-4"
                />
              )}
              {row.kind !== "file" && isLiteralSecret(row) && <LiteralSecretWarning className="order-last col-span-full" />}
            </li>
          ))}
        </ul>
      )}
      {canEdit && (
        <div className="flex flex-wrap items-center gap-1">
          <Button size="xs" variant="ghost" onClick={() => add("text")}>
            <Plus /> Add field
          </Button>
          <Button size="xs" variant="ghost" onClick={() => add("file")}>
            <Upload /> Add file
          </Button>
          {rows.length > 0 && !types && (
            <Button size="xs" variant="ghost" className="text-muted-foreground" onClick={() => setWithTypes(true)}>
              Set Content-Types
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

/** Which file a field sends, and choosing another. Without the right to edit, a file from your own device can still stand in for you alone. */
function FileValue({ ownerId, row }: { ownerId: string; row: FormRow }) {
  const { doc, device, canEdit, canSend } = useStudio();
  const files = useRoomFiles();
  const picks = useSyncExternalStore(device.subscribe, device.snapshot, device.snapshot);
  const input = useRef<HTMLInputElement>(null);
  const [picking, setPicking] = useState(false);
  const mine = pickedFor(picks, row);
  const inRoom = mine ? null : roomFileOf(files, row);
  const name = mine?.name ?? inRoom?.path ?? row.fileName ?? "";
  const problem = mine || inRoom || !row.fileName ? null : row.fileId ? "It isn't in this room any more." : "It's on someone's device. Choose your own to send it.";
  // Which file it's called in the shared request is an editor's to say first.
  const mayChoose = canEdit || (canSend && !!row.fileName);

  const fromDevice = (file: File) => {
    if (canEdit) updateRow(doc, ownerId, "form", row.id, { fileId: "", fileName: baseName(file.name) });
    device.pick(row.id, file, canEdit ? { fileName: baseName(file.name) } : row);
  };

  return (
    <div className="grid min-w-0 gap-0.5">
      <div className="flex min-w-0 items-center gap-1.5">
        {name && (
          <span className={cn("flex min-w-0 items-center gap-1.5 text-sm", problem && "text-muted-foreground")} title={name}>
            <FileIcon name={baseName(name)} />
            <span className="truncate font-mono text-xs">{name}</span>
            {mine && <span className="shrink-0 text-xs text-muted-foreground">{formatBytes(mine.size)}, on your device</span>}
          </span>
        )}
        {mayChoose && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="xs" variant={name && !problem ? "ghost" : "outline"} className="shrink-0" aria-label={name ? `Change the file of ${row.key || "field"}` : `Choose a file for ${row.key || "field"}`}>
                {name ? "Change" : "Choose a file"}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              {canEdit && (
                <DropdownMenuItem onSelect={() => setPicking(true)}>
                  <FolderOpen /> From this room...
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onSelect={() => input.current?.click()}>
                <Laptop /> From your device...
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        <input
          ref={input}
          type="file"
          className="hidden"
          tabIndex={-1}
          aria-label={`File for ${row.key || "field"}`}
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) fromDevice(file);
            // The same file again, after it changed, is a pick too.
            event.target.value = "";
          }}
        />
      </div>
      {problem && (
        <p className="flex items-start gap-1 text-xs text-warning">
          <TriangleAlert className="mt-0.5 size-3 shrink-0" aria-hidden />
          <span>{problem}</span>
        </p>
      )}
      {picking && <FilePicker open onOpenChange={setPicking} title="Choose a file to send" onPick={(file) => updateRow(doc, ownerId, "form", row.id, { fileId: file.id, fileName: file.path })} />}
    </div>
  );
}
