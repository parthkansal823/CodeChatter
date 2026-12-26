/** The console's Query tab: the editor with what helps to write in it (the AI, past queries, files), and under it what the last query answered. */
"use client";

import type { DatabaseSchema, QueryResult } from "@codechatter/contracts";
import { createFileAtPath, findByPath, textOf } from "@codechatter/workspace-model";
import { FileText, History, ListTree, Loader2, Play, Save, Sparkles } from "lucide-react";
import { useState, type FormEvent, type RefObject } from "react";
import { toast } from "sonner";

import { FilePicker } from "@/components/room/editor/file-picker";
import { useRoom } from "@/components/room/room-context";
import { useCandidateAiOff } from "@/components/room/tools/interview/use-interview";
import { useAiStatus } from "@/components/room/use-ai-status";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";

import { AskQuery } from "./ask-query-box";
import type { Connection } from "./connection";
import { ENGINES } from "./engines";
import { QueryEditor, type QueryEditorHandle } from "./query-editor";
import { forgetQueries, pastQueries, type PastQuery } from "./query-history";
import { duration, Results } from "./results";
import { splitSql, statementAt } from "./sql-text";

type Props = {
  connection: Connection;
  schema: DatabaseSchema | undefined;
  /** What's in the editor, kept by the console while the room is open. */
  draft: { read: () => string; write: (text: string) => void };
  result: QueryResult | null;
  /** The query `result` answers. */
  ran: string;
  busy: boolean;
  onRun: (query: string) => void;
  openFile: (fileId: string) => void;
  editor: RefObject<QueryEditorHandle | null>;
};

export function QueryTab({ connection, schema, draft, result, ran, busy, onRun, openFile, editor }: Props) {
  const { room, can, doc, me } = useRoom();
  const info = ENGINES[connection.engine];
  const [empty, setEmpty] = useState(() => !draft.read().trim());
  const [selection, setSelection] = useState(false);
  const [picking, setPicking] = useState(false);
  const [asking, setAsking] = useState<{ fix: { query: string; error: string } | null } | null>(null);
  const candidateAiOff = useCandidateAiOff();
  const ai = useAiStatus().data?.configured === true && can("room.chat") && !candidateAiOff;

  const run = () => {
    const text = editor.current?.selected() || draft.read();
    if (!busy && text.trim()) onRun(text);
  };
  const explain = () => {
    const selected = editor.current?.selected() ?? "";
    const statement = (selected.trim() ? splitSql(selected)[0] : statementAt(draft.read(), editor.current?.cursor() ?? 0))?.text;
    if (!statement) return;
    onRun(/^\s*explain\b/i.test(statement) ? statement : `${info.explain} ${statement}`);
  };
  const show = (text: string, instead?: string) => editor.current?.show(text, instead);

  return (
    <ResizablePanelGroup orientation="vertical">
      <ResizablePanel id="query" defaultSize="45%" minSize={120} className="flex flex-col">
        {ai && asking && <AskQuery connection={connection} schema={schema} current={draft.read} fix={asking.fix} onQuery={show} onClose={() => setAsking(null)} />}
        <div className="relative min-h-0 flex-1">
          <QueryEditor
            ref={editor}
            address={`${room.id}:${connection.id}`}
            engine={connection.engine}
            language={info.language}
            schema={schema}
            dataFiles={connection.dataFiles}
            initial={draft.read()}
            onChange={(text) => {
              draft.write(text);
              setEmpty(!text.trim());
            }}
            onRun={run}
            onSelection={setSelection}
          />
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1 border-t bg-panel px-2 py-1">
          <Button size="xs" disabled={busy || empty} title="Ctrl+Enter" onClick={run}>
            {busy ? <Loader2 className="animate-spin" /> : <Play />} {selection ? "Run selection" : "Run query"}
          </Button>
          {info.explain && (
            <Button size="xs" variant="ghost" disabled={busy || empty} title="How the database would run the statement the cursor is in" onClick={explain}>
              <ListTree /> Explain
            </Button>
          )}
          {ai && (
            <Button size="xs" variant="ghost" aria-expanded={asking !== null} onClick={() => setAsking((now) => (now ? null : { fix: null }))}>
              <Sparkles /> Ask AI
            </Button>
          )}
          <div className="ml-auto flex items-center gap-1">
            <PastQueries roomId={room.id} database={connection.id} result={result} onPick={show} />
            <Button size="xs" variant="ghost" onClick={() => setPicking(true)}>
              <FileText /> <span className="@max-xl:sr-only">Open a file</span>
            </Button>
            {can("files.edit") && (
              <SaveQuery
                extension={info.language === "sql" ? "sql" : info.language === "javascript" ? "js" : "redis"}
                disabled={empty}
                onSave={(path) => {
                  if (findByPath(doc, path)) return "The room already has a file with that name.";
                  try {
                    const id = createFileAtPath(doc, path, `${draft.read().trimEnd()}\n`, me.user.id);
                    toast.success(`Saved as ${path}`, { action: { label: "Open", onClick: () => openFile(id) } });
                    return null;
                  } catch (error) {
                    return error instanceof Error ? error.message : "It couldn't be saved there.";
                  }
                }}
              />
            )}
          </div>
        </div>
        <FilePicker
          open={picking}
          onOpenChange={setPicking}
          title="Open a query from this room"
          onPick={(file) => {
            const text = textOf(doc, file.id)?.toString();
            if (text?.trim()) show(text.trimEnd());
            else toast.error(`${file.name} has no text to show.`);
          }}
        />
      </ResizablePanel>
      <ResizableHandle />
      <ResizablePanel id="results" minSize={80}>
        <div role="region" aria-label="Results" tabIndex={0} className="h-full overflow-auto p-2 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
          <Results
            result={result}
            busy={busy}
            hint={`Ctrl+Enter runs it. ${connection.dataFiles ? "SQL over the room's files by path, like select * from 'data/sales.csv'." : info.hint}`}
            onFix={ai ? (error) => setAsking({ fix: { query: ran, error } }) : undefined}
          />
        </div>
      </ResizablePanel>
    </ResizablePanelGroup>
  );
}

const when = new Intl.DateTimeFormat("en", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

function PastQueries({ roomId, database, result, onPick }: { roomId: string; database: string; result: QueryResult | null; onPick: (text: string) => void }) {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<PastQuery[]>([]);
  // Read when opened, and again when a query finishes with it open.
  const [seen, setSeen] = useState<QueryResult | null>(null);
  if (open && seen !== result) {
    setSeen(result);
    setList(pastQueries(roomId, database));
  }
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) {
          setSeen(result);
          setList(pastQueries(roomId, database));
        }
        setOpen(next);
      }}
    >
      <PopoverTrigger asChild>
        <Button size="xs" variant="ghost">
          <History /> <span className="@max-xl:sr-only">Past queries</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(26rem,calc(100vw-1rem))] p-0">
        <div className="flex h-9 items-center border-b px-3 text-xs">
          <h3 className="font-medium">Queries you ran here</h3>
          {list.length > 0 && (
            <Button
              size="xs"
              variant="ghost"
              className="ml-auto"
              onClick={() => {
                forgetQueries(roomId, database);
                setList([]);
              }}
            >
              Clear
            </Button>
          )}
        </div>
        {list.length === 0 ? (
          <p className="p-3 text-xs text-muted-foreground">None yet. They&apos;re kept in this browser, for you only.</p>
        ) : (
          <ul className="max-h-72 overflow-y-auto p-1">
            {list.map((query) => (
              <li key={query.at}>
                <button
                  type="button"
                  className="grid w-full gap-0.5 rounded-sm px-2 py-1.5 text-left text-xs outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={() => {
                    setOpen(false);
                    onPick(query.text);
                  }}
                >
                  <span className="line-clamp-2 font-mono break-all">{query.text}</span>
                  <span className="text-muted-foreground">
                    {when.format(query.at)} · {query.failed ? "Failed" : duration(query.ms)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  );
}

function SaveQuery({ extension, disabled, onSave }: { extension: string; disabled: boolean; onSave: (path: string) => string | null }) {
  const [open, setOpen] = useState(false);
  const [path, setPath] = useState(`queries/query.${extension}`);
  const [problem, setProblem] = useState<string | null>(null);
  const save = (event: FormEvent) => {
    event.preventDefault();
    const named = path.trim().replace(/^\/+/, "");
    if (!named) return;
    const why = onSave(/\.[^./]+$/.test(named) ? named : `${named}.${extension}`);
    setProblem(why);
    if (!why) setOpen(false);
  };
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setProblem(null);
        setOpen(next);
      }}
    >
      <PopoverTrigger asChild>
        <Button size="xs" variant="ghost" disabled={disabled}>
          <Save /> <span className="@max-xl:sr-only">Save</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 p-3">
        <form onSubmit={save} className="grid gap-2">
          <Label htmlFor="save-query-as" className="text-xs">
            Save as a file in the room
          </Label>
          <Input id="save-query-as" autoFocus value={path} maxLength={200} className="h-8 font-mono text-xs" onChange={(e) => setPath(e.target.value)} />
          {problem && (
            <p role="alert" className="text-xs text-destructive">
              {problem}
            </p>
          )}
          <Button size="sm" type="submit" disabled={!path.trim()}>
            Save
          </Button>
        </form>
      </PopoverContent>
    </Popover>
  );
}
