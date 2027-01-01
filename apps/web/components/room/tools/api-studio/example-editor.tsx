/** What a request answers while the room's mock server is on: saved from a real response, or written here before there's a server at all. */
"use client";

import { MOCK_ASKS, redactSecrets, substituteVariables } from "@codechatter/contracts";
import { setText } from "@codechatter/workspace-model";
import { MOST_EXAMPLES } from "@codechatter/workspace-model/api-mock";
import { Braces, FilePen, Plus, Server, Trash2 } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

import { CompactSelect } from "./compact-select";
import { useMockToken } from "./connection";
import { CONTENT_TYPES, contentTypeOf, exampleName, headerLines, nextExample, parseHeaderLines, STATUS_NAMES, withContentType } from "./example";
import { formatBytes, statusTone } from "./format";
import { addExample, exampleText, patchExample, removeExample, sendExample, type RequestData, type RequestExample, type SavedExample } from "./model";
import { useStudio } from "./studio-context";
import { WaitSelect } from "./wait-select";
import { YTextArea } from "./ytext-area";

export function ExampleEditor({ request }: { request: RequestData }) {
  const { doc, canEdit, user, openDialog } = useStudio();
  const [chosen, setChosen] = useState<string | null>(null);
  const { examples } = request;
  const example = examples.find(({ key }) => key === chosen) ?? examples.find(({ key }) => key === request.sentExample);
  const full = examples.length >= MOST_EXAMPLES;
  const add = (made: Pick<SavedExample, "status" | "statusText" | "headers" | "body">) => setChosen(addExample(doc, request.id, { ...made, bodyEncoding: "text", savedAt: Date.now(), savedBy: user.name }));

  if (!example) {
    return (
      <div className="grid max-w-prose justify-items-start gap-2 p-3 text-sm text-muted-foreground">
        <p>No example yet. The mock server sends a request&apos;s example, so a frontend can be started before its backend.</p>
        <div className="flex flex-wrap gap-1.5">
          {canEdit && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => add({ status: 200, statusText: "OK", headers: [["Content-Type", "application/json"]], body: "{\n  \n}" })}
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
  const another = canEdit && (
    <Button size="xs" variant="ghost" disabled={full} title={full ? `A request can have ${MOST_EXAMPLES}` : "An error, say, or an empty list"} onClick={() => add(nextExample(examples.map(({ status }) => status)))}>
      <Plus /> Add another
    </Button>
  );
  return (
    <div className="flex h-full min-h-0 flex-col">
      {examples.length > 1 && (
        <div role="group" aria-label="Examples" className="flex shrink-0 flex-wrap items-center gap-1 border-b px-3 py-1.5">
          {examples.map((one) => (
            <button
              key={one.key}
              type="button"
              aria-pressed={one.key === example.key}
              onClick={() => setChosen(one.key)}
              className={cn("inline-flex h-6 max-w-48 items-center gap-1.5 rounded-md border px-2 text-xs", one.key === example.key ? "bg-accent font-medium text-foreground" : "text-muted-foreground hover:text-foreground")}
            >
              <span className={cn("font-mono", statusTone(one.status))}>{one.status}</span>
              <span className="truncate">{exampleName(one)}</span>
              {one.key === request.sentExample && (
                <>
                  <Server aria-hidden className="size-3 shrink-0" />
                  <span className="sr-only">, sent</span>
                </>
              )}
            </button>
          ))}
          {another}
        </div>
      )}
      <Written key={example.key} request={request} example={example} another={examples.length === 1 && another} />
    </div>
  );
}

function Written({ request, example, another }: { request: RequestData; example: RequestExample; another: ReactNode }) {
  const { doc, canEdit, openDialog } = useStudio();
  const on = Boolean(useMockToken(doc));
  const { key } = example;
  const text = exampleText(doc, request.id, key);
  const sent = request.examples.find((one) => one.key === request.sentExample);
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
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b px-3 py-1.5">
        <StatusField key={example.status} status={example.status} disabled={!canEdit} onChange={(status) => patchExample(doc, request.id, key, { status, statusText: STATUS_NAMES[status] ?? "" })} />
        <CompactSelect
          label="Content type"
          value={type}
          options={types}
          disabled={!canEdit || file}
          onChange={(next) => patchExample(doc, request.id, key, { headers: withContentType(example.headers, next) })}
          className="w-32"
        />
        <WaitSelect label="When it answers" ms={example.waitMs ?? 0} disabled={!canEdit} onChange={(waitMs) => patchExample(doc, request.id, key, { waitMs })} />
        {request.examples.length > 1 && <NameField key={example.name ?? ""} example={example} disabled={!canEdit} onChange={(name) => patchExample(doc, request.id, key, { name })} />}
        {json && !file && canEdit && text && (
          <Button size="xs" variant="ghost" onClick={format}>
            <Braces /> Format
          </Button>
        )}
        {canEdit && (
          <div className="ml-auto flex flex-wrap items-center">
            {another}
            <Button size="xs" variant="ghost" onClick={() => removeExample(doc, request.id, key)}>
              <Trash2 /> Remove example
            </Button>
          </div>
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
              <Button size="xs" variant="outline" className="mx-3 mt-2" onClick={() => patchExample(doc, request.id, key, {})}>
                <FilePen /> Edit
              </Button>
            )}
            <pre className="w-full p-3 font-mono text-sm break-words whitespace-pre-wrap">{example.body}</pre>
          </div>
        )}
      </div>
      <Headers key={headerLines(example.headers)} headers={example.headers} disabled={!canEdit} onChange={(headers) => patchExample(doc, request.id, key, { headers: withContentType(headers, type) })} />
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
        {sent && sent.key !== key && (
          <>
            {on ? "The mock server sends" : "It would send"} “{`${sent.status} ${exampleName(sent)}`.trim()}”.
            {canEdit && (
              <button type="button" className="min-h-6 underline underline-offset-2 hover:text-foreground" onClick={() => sendExample(doc, request.id, key)}>
                Send this one
              </button>
            )}
            <span className="ml-1">
              A call with the header <code className="font-mono break-all">{MOCK_ASKS.code}: {example.status}</code> gets this.
            </span>
          </>
        )}
        {!on ? "The mock server is off." : sent?.key === key && "The mock server sends this."}{" "}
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

function NameField({ example, disabled, onChange }: { example: RequestExample; disabled: boolean; onChange: (name: string) => void }) {
  const [value, setValue] = useState(example.name ?? "");
  const save = () => value.trim() !== (example.name ?? "") && onChange(value.trim());
  return (
    <Input
      aria-label="Example name"
      value={value}
      placeholder={exampleName({ ...example, name: "" }) || "Name"}
      maxLength={100}
      readOnly={disabled}
      onChange={(event) => setValue(event.target.value)}
      onBlur={save}
      onKeyDown={(event) => event.key === "Enter" && save()}
      className="h-7 w-40 px-2 text-sm md:text-sm"
    />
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
