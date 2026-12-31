/** What a request answers while the room's mock server is on: saved from a real response, or written here before there's a server at all. */
"use client";

import { redactSecrets, substituteVariables } from "@codechatter/contracts";
import { setText } from "@codechatter/workspace-model";
import { Braces, FilePen, Server, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

import { CompactSelect } from "./compact-select";
import { useMockToken } from "./connection";
import { CONTENT_TYPES, contentTypeOf, headerLines, parseHeaderLines, STATUS_NAMES, withContentType } from "./example";
import { formatBytes } from "./format";
import { exampleText, patchExample, setExample, type RequestData, type SavedExample } from "./model";
import { useStudio } from "./studio-context";
import { YTextArea } from "./ytext-area";

export function ExampleEditor({ request }: { request: RequestData }) {
  const { doc, canEdit, user, openDialog } = useStudio();
  const { example } = request;

  if (!example) {
    return (
      <div className="grid max-w-prose justify-items-start gap-2 p-3 text-sm text-muted-foreground">
        <p>No example yet. The mock server sends a request&apos;s example, so a frontend can be started before its backend.</p>
        <div className="flex flex-wrap gap-1.5">
          {canEdit && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => setExample(doc, request.id, { status: 200, statusText: "OK", headers: [["Content-Type", "application/json"]], body: "{\n  \n}", bodyEncoding: "text", savedAt: Date.now(), savedBy: user.name })}
            >
              <FilePen /> Write an example
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={() => openDialog({ kind: "mock" })}>
            <Server /> Mock server
          </Button>
        </div>
        {canEdit && <p className="text-xs">Or send the request, and choose Save example in its response.</p>}
      </div>
    );
  }
  return <Written request={request} example={example} />;
}

function Written({ request, example }: { request: RequestData; example: SavedExample }) {
  const { doc, canEdit, openDialog } = useStudio();
  const on = Boolean(useMockToken(doc));
  const text = exampleText(doc, request.id);
  const file = example.bodyEncoding === "base64";
  const type = contentTypeOf(example.headers);
  const json = /[/+]json$/.test(type);
  const types = CONTENT_TYPES.some(({ id }) => id === type) ? CONTENT_TYPES : [...CONTENT_TYPES, { id: type, label: type || "Not set" }];
  const problem = useMemo(() => (json && !file ? jsonProblem(example.body) : null), [json, file, example.body]);
  const hasKey = useMemo(() => !file && redactSecrets(example.body) !== example.body, [file, example.body]);

  const format = () => {
    try {
      const next = JSON.stringify(JSON.parse(example.body), null, 2);
      if (text) setText(text, next);
    } catch {
      toast.error("Can't format this: it isn't valid JSON by itself. A {{variable}} has to be in quotes for that.");
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b px-3 py-1.5">
        <StatusField key={example.status} status={example.status} disabled={!canEdit} onChange={(status) => patchExample(doc, request.id, { status, statusText: STATUS_NAMES[status] ?? "" })} />
        <CompactSelect
          label="Content type"
          value={type}
          options={types}
          disabled={!canEdit || file}
          onChange={(next) => patchExample(doc, request.id, { headers: withContentType(example.headers, next) })}
          className="w-32"
        />
        {json && !file && canEdit && text && (
          <Button size="xs" variant="ghost" onClick={format}>
            <Braces /> Format
          </Button>
        )}
        {canEdit && (
          <Button size="xs" variant="ghost" className="ml-auto" onClick={() => setExample(doc, request.id, null)}>
            <Trash2 /> Remove example
          </Button>
        )}
      </div>
      <div className="min-h-28 flex-1 overflow-auto">
        {file ? (
          <p className="p-3 text-sm text-muted-foreground">A file of {formatBytes(Math.floor((example.body.length * 3) / 4))}, sent as it came.</p>
        ) : text ? (
          <YTextArea text={text} label="Example body" placeholder={json ? '{\n  "id": {{petId}},\n  "name": "Rex"\n}' : "What it answers"} readOnly={!canEdit} />
        ) : (
          <div className="grid justify-items-start">
            {canEdit && (
              <Button size="xs" variant="outline" className="mx-3 mt-2" onClick={() => patchExample(doc, request.id, {})}>
                <FilePen /> Edit
              </Button>
            )}
            <pre className="w-full p-3 font-mono text-sm break-words whitespace-pre-wrap">{example.body}</pre>
          </div>
        )}
      </div>
      <Headers key={headerLines(example.headers)} headers={example.headers} disabled={!canEdit} onChange={(headers) => patchExample(doc, request.id, { headers: withContentType(headers, type) })} />
      {problem && (
        <p role="status" className="shrink-0 border-t px-3 py-1.5 text-xs text-warning">
          Invalid JSON: {problem}
        </p>
      )}
      {hasKey && (
        <p role="status" className="shrink-0 border-t px-3 py-1.5 text-xs text-warning">
          Something here looks like a key or password. The mock server takes it out, but everyone in the room can read it here.
        </p>
      )}
      <p className="flex shrink-0 flex-wrap items-center gap-x-1 border-t px-3 py-1 text-xs text-muted-foreground">
        {on ? "The mock server sends this." : "The mock server is off."}{" "}
        <button type="button" className="min-h-6 underline underline-offset-2 hover:text-foreground" onClick={() => openDialog({ kind: "mock" })}>
          {on ? "Its address" : "Turn it on"}
        </button>
      </p>
    </div>
  );
}

/** Whether it's JSON once its {{variables}} are filled in. */
function jsonProblem(body: string): string | null {
  if (!body.trim()) return null;
  try {
    JSON.parse(substituteVariables(body, () => "0").text);
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : "Not valid JSON.";
  }
}

function StatusField({ status, disabled, onChange }: { status: number; disabled: boolean; onChange: (status: number) => void }) {
  const [value, setValue] = useState(String(status));
  const save = () => {
    const next = Number(value);
    if (/^\d{3}$/.test(value) && next >= 200 && next <= 599) {
      if (next !== status) onChange(next);
    } else setValue(String(status));
  };
  return (
    <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
      Status
      <Input
        aria-label="Status"
        value={value}
        list="api-example-statuses"
        inputMode="numeric"
        maxLength={3}
        readOnly={disabled}
        onChange={(event) => setValue(event.target.value.replace(/\D/g, ""))}
        onBlur={save}
        onKeyDown={(event) => event.key === "Enter" && save()}
        className="h-7 w-16 px-2 font-mono text-sm md:text-sm"
      />
      <span className="max-sm:hidden">{STATUS_NAMES[status] ?? ""}</span>
      <datalist id="api-example-statuses">
        {Object.entries(STATUS_NAMES).map(([code, name]) => (
          <option key={code} value={code}>
            {name}
          </option>
        ))}
      </datalist>
    </label>
  );
}

function Headers({ headers, disabled, onChange }: { headers: SavedExample["headers"]; disabled: boolean; onChange: (headers: SavedExample["headers"]) => void }) {
  const lines = headerLines(headers);
  const [value, setValue] = useState(lines);
  const count = lines ? lines.split("\n").length : 0;
  return (
    <details className="shrink-0 border-t">
      <summary className="min-h-6 cursor-pointer px-3 py-1 text-xs text-muted-foreground">Other headers{count > 0 && ` (${count})`}</summary>
      <Textarea
        aria-label="Example headers, one on each line"
        value={value}
        readOnly={disabled}
        placeholder={"X-Total-Count: 12\nETag: \"v1\""}
        spellCheck={false}
        rows={3}
        onChange={(event) => setValue(event.target.value)}
        onBlur={() => value !== lines && onChange(parseHeaderLines(value))}
        className="max-h-40 rounded-none border-0 px-3 py-1 font-mono text-sm shadow-none md:text-sm"
      />
    </details>
  );
}
