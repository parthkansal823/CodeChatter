/**
 * One database, open: its tables beside their rows, their structure, a query editor
 * and a diagram. Everything goes through the API and the runner, into the database's
 * own container (or, for a SQLite or DuckDB file, the room's sandbox); the browser
 * never connects to it. Anyone in the room can look; queries and changes need
 * terminal rights. What each kind can do is in connection.ts and engines.ts.
 */
"use client";

import type { QueryResult, TableFilter } from "@codechatter/contracts";
import { createFileAtPath, findByPath } from "@codechatter/workspace-model";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Download, FileText, Loader2, PanelLeft, RotateCcw, Trash2, Undo2, Upload, X } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { diagramPath } from "@/components/room/ai-diagram/answer";
import { FilePicker } from "@/components/room/editor/file-picker";
import { useRoom } from "@/components/room/room-context";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { IconTile } from "@/components/ui/icon-tile";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { api, ApiError } from "@/lib/api";
import { cn } from "@/lib/utils";

import { writtenTable } from "./complete";
import { connect, type ConsoleTarget, sameTable, tableLabel, type TableRef } from "./connection";
import { DATA_FILES_ICON, ENGINES } from "./engines";
import { DiagramTab } from "./diagram-tab";
import { NothingOpen } from "./nothing-open";
import type { QueryEditorHandle } from "./query-editor";
import { rememberQuery } from "./query-history";
import { QueryTab } from "./query-tab";
import { sampleFor } from "./samples";
import { changesEveryRow } from "./sql-text";
import { TableList } from "./table-list";
import { FIRST_PAGE, type RowsView, TableRows } from "./table-rows";
import { TableStructure } from "./table-structure";

/** What a file to load usually is, for the browser's file chooser (any file can still be picked). */
const LOADS = { sql: ".sql,.txt", javascript: ".gz,.archive,.js", plaintext: ".txt,.redis" } as const;

type Tab = "rows" | "structure" | "query" | "diagram";
type Place = { tab: Tab; table: TableRef | null };

/** What each person was writing and looking at, per room and database, kept while the room is open. */
const drafts = new Map<string, string>();
const places = new Map<string, Place>();

const said = (error: unknown) => (error instanceof ApiError ? error.detail : "Couldn't reach the database.");

export function DatabaseConsole({ target, onBack, onClose, openFile }: { target: ConsoleTarget; onBack: () => void; onClose: () => void; openFile: (fileId: string) => void }) {
  const { room, can, doc, me } = useRoom();
  const queryClient = useQueryClient();
  const connection = useMemo(() => connect(room.id, target), [room.id, target]);
  const { engine, dataFiles, title, id } = connection;
  const info = ENGINES[engine];
  const canQuery = can("terminal.open");
  const here = `${room.id}:${id}`;

  const [place, setPlaceState] = useState<Place>(() => places.get(here) ?? { tab: "rows", table: null });
  const setPlace = (next: Place) => {
    places.set(here, next);
    setPlaceState(next);
  };
  const [view, setView] = useState<RowsView>(FIRST_PAGE);
  /** The tables left by following a value to the row it refers to, to go back to. */
  const [trail, setTrail] = useState<{ table: TableRef; view: RowsView }[]>([]);
  /** Only where there's no room for both: the list of tables, or what's in one. */
  const [listing, setListing] = useState(() => place.table === null);

  const schema = useQuery({
    queryKey: ["database-schema", room.id, id],
    // Code in the sandbox changes tables too: ask again each time the console opens.
    staleTime: 0,
    queryFn: connection.schema,
  });
  const tables = schema.data?.tables;
  const table = (place.table && tables?.find((t) => sameTable(t, place.table!))) ?? null;
  const refresh = () => {
    void schema.refetch();
    void queryClient.invalidateQueries({ queryKey: ["database-rows", room.id, id] });
  };

  const open = (next: TableRef, filters: TableFilter[] = []) => {
    setPlace({ tab: place.tab === "structure" && filters.length === 0 ? "structure" : "rows", table: { name: next.name, ...(next.schema && { schema: next.schema }) } });
    setView({ ...FIRST_PAGE, filters });
    setTrail([]);
    setListing(false);
  };
  const follow = (next: TableRef, filters: TableFilter[]) => {
    const from = { table: place.table!, view };
    open(next, filters);
    setTrail([...trail, from]);
  };
  const goBack = () => {
    const last = trail.at(-1)!;
    setPlace({ tab: "rows", table: last.table });
    setView(last.view);
    setTrail(trail.slice(0, -1));
  };

  const editor = useRef<QueryEditorHandle | null>(null);
  const draft = useMemo(() => ({ read: () => drafts.get(here) ?? info.first, write: (text: string) => void drafts.set(here, text) }), [here, info.first]);
  const [answer, setAnswer] = useState<{ query: string; result: QueryResult } | null>(null);
  const showQuery = (text: string) => {
    setPlace({ ...place, tab: "query" });
    setListing(false);
    // A console nobody has written in yet starts with a query of its own, which gives way.
    editor.current?.show(text, draft.read() === info.first ? info.first : undefined);
  };
  const run = useMutation({
    mutationFn: (query: string) => connection.query(query),
    onSuccess: (result, query) => {
      setAnswer({ query, result });
      rememberQuery(room.id, id, { text: query.trim(), at: Date.now(), ms: result.ms, failed: result.error !== null });
      refresh();
    },
    onError: (error) => toast.error(said(error)),
  });
  const runQuery = (query: string) => {
    const every = info.language === "sql" ? changesEveryRow(query) : null;
    if (every && !window.confirm(`This will ${every.does} every row of ${every.table}: it has no WHERE. Run it?`)) return;
    run.mutate(query);
  };

  // Seeds and backups: one of the room's files, or one from this computer, run through the database's client.
  const [picking, setPicking] = useState(false);
  const upload = useRef<HTMLInputElement>(null);
  const load = useMutation({
    mutationFn: (source: { path: string } | { file: File }) =>
      "path" in source
        ? api<QueryResult>(connection.load!.fromRoom(source.path), { method: "POST" })
        : api<QueryResult>(connection.load!.url, { method: "POST", body: source.file, headers: { "content-type": "application/octet-stream" } }),
    onSuccess: (result) => {
      setAnswer({ query: "", result });
      setPlace({ ...place, tab: "query" });
      setListing(false);
      refresh();
    },
    onError: (error) => toast.error(said(error)),
  });
  const reset = useMutation({
    mutationFn: () => api(connection.resetUrl!, { method: "POST" }),
    onSuccess: () => {
      toast.success(`${title} was reset. It's starting again, empty.`);
      places.delete(here);
      // What was in it is gone, and the list should say it is starting.
      queryClient.removeQueries({ queryKey: ["database-schema", room.id, id] });
      queryClient.removeQueries({ queryKey: ["database-rows", room.id, id] });
      void queryClient.invalidateQueries({ queryKey: ["databases", room.id] });
      onBack();
    },
    onError: (error) => toast.error(said(error)),
  });
  const sample = useMutation({
    mutationFn: () => connection.query(sampleFor(engine).load),
    onSuccess: async (result) => {
      if (result.error) {
        setAnswer({ query: "", result });
        setPlace({ ...place, tab: "query" });
        return;
      }
      const { data } = await schema.refetch();
      const first = data?.tables.find((t) => t.name === "orders") ?? data?.tables[0];
      // Something worth asking of it, ready to run, unless they've written something of their own.
      if (draft.read() === info.first) editor.current?.show(sampleFor(engine).ask, info.first);
      if (first) open(first);
      toast.success("Sample data added. There's a query to try in the Query tab.");
    },
    onError: (error) => toast.error(said(error)),
  });
  const drop = useMutation({
    mutationFn: async (gone: TableRef & { detail?: string }) => {
      const text = engine === "mongo" ? `db.getCollection(${JSON.stringify(gone.name)}).drop()` : `drop ${gone.detail === "view" ? "view" : "table"} ${writtenTable(engine, gone)}`;
      const { error } = await connection.query(text);
      if (error) throw new ApiError(400, error);
    },
    onSuccess: (_, gone) => {
      toast.success(`Deleted ${tableLabel(gone)}`);
      setPlace({ tab: "rows", table: null });
      setListing(true);
      refresh();
    },
    onError: (error) => toast.error(said(error)),
  });

  const relational = info.language === "sql" && !dataFiles;
  // An empty database has no list to pick from: how to start it is what to show.
  const showList = listing && tables?.length !== 0;
  const tab: Tab = (place.tab === "query" && !canQuery) || (place.tab === "diagram" && !relational) || (place.tab === "structure" && engine === "redis") ? "rows" : place.tab;
  const Icon = dataFiles ? DATA_FILES_ICON : info.icon;

  return (
    <div data-own-run-key className="@container flex h-full min-h-0 flex-col bg-background">
      <header className="flex h-10 shrink-0 items-center gap-2 border-b bg-chrome px-2">
        <Button variant="ghost" size="icon-sm" aria-label="Back to databases" title="Back to databases" onClick={onBack}>
          <ArrowLeft />
        </Button>
        <IconTile icon={Icon} tone={dataFiles ? "green" : info.tone} size="sm" />
        <h2 className={cn("truncate text-sm font-medium", connection.path && "font-mono")}>{title}</h2>
        {(connection.path || dataFiles) && <span className="shrink-0 text-xs text-muted-foreground @max-md:sr-only">{info.name}</span>}
        <div className="ml-auto flex shrink-0 items-center gap-1">
          {connection.backupUrl && can("code.run") && (
            <Button asChild size="xs" variant="ghost">
              <a href={connection.backupUrl} download>
                <Download /> <span className="@max-xl:sr-only">Backup</span>
              </a>
            </Button>
          )}
          {connection.load && canQuery && (
            <>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button size="xs" variant="ghost" disabled={load.isPending}>
                    {load.isPending ? <Loader2 className="animate-spin" /> : <Upload />} <span className="@max-xl:sr-only">Load a file</span>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => setPicking(true)}>
                    <FileText /> From this room…
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => upload.current?.click()}>
                    <Upload /> From your computer…
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              <input
                ref={upload}
                type="file"
                hidden
                aria-label="File to load"
                accept={LOADS[info.language]}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) load.mutate({ file });
                  e.target.value = "";
                }}
              />
            </>
          )}
          {connection.resetUrl && canQuery && (
            <Button
              size="xs"
              variant="ghost"
              disabled={reset.isPending}
              onClick={() => {
                if (window.confirm(`Reset ${title}? All its data is deleted, and it starts again empty.`)) reset.mutate();
              }}
            >
              <RotateCcw /> <span className="@max-xl:sr-only">Reset</span>
            </Button>
          )}
          <Button variant="ghost" size="icon-sm" aria-label="Close" title="Close" onClick={onClose}>
            <X />
          </Button>
        </div>
      </header>
      <FilePicker open={picking} onOpenChange={setPicking} title={`Run a file in ${title}`} onPick={(file) => load.mutate({ path: file.path })} />

      <div className="flex min-h-0 flex-1">
        <TableList
          className={cn("w-60 shrink-0 border-r @max-xl:w-full @max-xl:border-r-0", !showList && "@max-xl:hidden")}
          connection={connection}
          schema={schema.data}
          error={schema.isError ? said(schema.error) : null}
          fetching={schema.isFetching}
          selected={place.table}
          onRefresh={refresh}
          onOpen={open}
          onNew={canQuery && !dataFiles ? () => showQuery(info.create) : null}
        />
        <Tabs value={tab} onValueChange={(next) => setPlace({ ...place, tab: next as Tab })} className={cn("min-h-0 min-w-0 flex-1 gap-0", showList && "@max-xl:hidden")}>
          <div className="flex h-9 shrink-0 items-center gap-1 overflow-x-auto border-b bg-chrome px-2">
            <Button size="xs" variant="ghost" className="@xl:hidden" onClick={() => setListing(true)}>
              <PanelLeft /> {connection.listName}
            </Button>
            <TabsList variant="line" className="h-9 p-0 [&>button]:px-2.5 [&>button]:text-xs [&>button]:after:bottom-0!" aria-label={title}>
              <TabsTrigger value="rows">{engine === "mongo" ? "Documents" : engine === "redis" ? "Value" : "Rows"}</TabsTrigger>
              {engine !== "redis" && <TabsTrigger value="structure">Structure</TabsTrigger>}
              {canQuery && <TabsTrigger value="query">Query</TabsTrigger>}
              {relational && <TabsTrigger value="diagram">Diagram</TabsTrigger>}
            </TabsList>
            {trail.length > 0 && tab === "rows" && (
              <Button size="xs" variant="ghost" className="ml-auto" onClick={goBack}>
                <Undo2 /> Back to {tableLabel(trail.at(-1)!.table)}
              </Button>
            )}
            {table && trail.length === 0 && (tab === "rows" || tab === "structure") && <p className="ml-auto truncate font-mono text-xs text-muted-foreground @max-md:sr-only">{tableLabel(table)}</p>}
          </div>

          <TabsContent value="rows" className="flex min-h-0 flex-col">
            {table ? (
              <TableRows key={tableLabel(table)} connection={connection} table={table} view={view} onView={setView} onFollow={follow} onQuery={canQuery ? showQuery : null} onChanged={refresh} />
            ) : (
              <NothingOpen
                connection={connection}
                tables={tables?.length ?? null}
                gone={place.table && tables ? tableLabel(place.table) : null}
                onSample={canQuery && !dataFiles ? () => sample.mutate() : null}
                adding={sample.isPending}
                onNew={canQuery && !dataFiles ? () => showQuery(info.create) : null}
              />
            )}
          </TabsContent>
          <TabsContent value="structure" className="flex min-h-0 flex-col">
            {table && schema.data ? (
              <TableStructure
                engine={engine}
                table={table}
                schema={schema.data}
                onOpen={open}
                actions={
                  canQuery &&
                  !dataFiles && (
                    <Button
                      size="xs"
                      variant="outline"
                      className="text-destructive"
                      disabled={drop.isPending}
                      onClick={() => {
                        const holds = table.detail === "view" ? "" : table.rows ? ` and its ${table.about ? "about " : ""}${table.rows.toLocaleString("en")} ${table.rows === 1 ? "row" : "rows"}` : " and what's in it";
                        if (window.confirm(`Delete ${tableLabel(table)}${holds}? This can't be undone.`)) drop.mutate(table);
                      }}
                    >
                      <Trash2 /> Delete this {table.detail === "view" ? "view" : info.things.one}
                    </Button>
                  )
                }
              />
            ) : (
              <NothingOpen connection={connection} tables={tables?.length ?? null} gone={null} onSample={null} adding={false} onNew={null} />
            )}
          </TabsContent>
          {canQuery && (
            // Kept while another tab is open: what's written, selected and undone stays.
            <TabsContent value="query" forceMount className="min-h-0 data-[state=inactive]:hidden">
              <QueryTab
                connection={connection}
                schema={schema.data}
                draft={draft}
                result={answer?.result ?? null}
                ran={answer?.query ?? ""}
                busy={run.isPending || load.isPending}
                onRun={runQuery}
                openFile={openFile}
                editor={editor}
              />
            </TabsContent>
          )}
          {relational && (
            <TabsContent value="diagram" className="flex min-h-0 flex-col">
              <DiagramTab
                name={title}
                schema={schema.data}
                onSave={
                  can("files.edit")
                    ? (text) => {
                        const path = diagramPath(`${title} tables`, (candidate) => findByPath(doc, candidate) !== null);
                        const made = createFileAtPath(doc, path, text, me.user.id);
                        toast.success(`Saved as ${path}`, { action: { label: "Open", onClick: () => openFile(made) } });
                      }
                    : null
                }
              />
            </TabsContent>
          )}
        </Tabs>
      </div>
    </div>
  );
}
