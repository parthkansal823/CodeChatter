/**
 * One-click databases (roadmap §14 D): PostgreSQL, MySQL, MariaDB, MongoDB and
 * Redis, each next to the room's sandbox on its private network. Code in
 * terminals and Run reaches them by name, with the connection already in its
 * environment; nothing outside the room can. Below them, the room's SQLite and DuckDB
 * files, and its data files for DuckDB, which need no server: the console opens them
 * in the sandbox.
 */
"use client";

import { DATABASE_KINDS, DATABASES, type DatabaseConnection, type DatabaseKind, type DatabaseStatus, type DuckdbListing, type SqliteFile } from "@codechatter/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Code2, Copy, Loader2, Play, RefreshCw, Square, Table2, Trash2, TriangleAlert, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { ToolMark } from "@/components/room/tools/tool-mark";
import { LoadError } from "@/components/room/load-error";
import { useRoom } from "@/components/room/room-context";
import { formatBytes } from "@/components/room/tools/api-studio/format";
import type { RoomToolProps } from "@/components/room/tools/registry";
import { Button } from "@/components/ui/button";
import { IconTile } from "@/components/ui/icon-tile";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { api, ApiError } from "@/lib/api";
import { copyText } from "@/lib/clipboard";
import { cn } from "@/lib/utils";

import type { ConsoleTarget } from "./connection";
import { DatabaseConsole } from "./database-console";
import { DATA_FILES_ICON, ENGINES } from "./engines";
import { snippetsFor } from "./snippets";

type Change = "start" | "stop" | "delete";

/** Which database each room had open, so closing and reopening the tool returns to it. */
const lastOpened = new Map<string, ConsoleTarget>();

const STATE: Record<DatabaseStatus["state"], { label: string; dot: string }> = {
  off: { label: "Off", dot: "bg-muted-foreground/40" },
  starting: { label: "Starting", dot: "animate-pulse bg-warning" },
  running: { label: "Running", dot: "bg-success" },
  stopped: { label: "Stopped, data kept", dot: "bg-muted-foreground/40" },
  failed: { label: "Didn't start", dot: "bg-destructive" },
};

export default function DatabasesTool({ close, openFile }: RoomToolProps) {
  const { room, can } = useRoom();
  const queryClient = useQueryClient();
  const key = ["databases", room.id];
  const list = useQuery({
    queryKey: key,
    queryFn: () => api<DatabaseStatus[]>(`/api/rooms/${room.id}/databases`),
    // Quick while one starts, then slow.
    refetchInterval: (query) => (query.state.data?.some((d) => d.state === "starting") ? 1500 : 5000),
  });
  const change = useMutation({
    mutationFn: ({ kind, to }: { kind: DatabaseKind; to: Change }) => api<DatabaseStatus[]>(`/api/rooms/${room.id}/databases/${kind}${to === "stop" ? "/stop" : ""}`, { method: to === "delete" ? "DELETE" : "POST" }),
    onSuccess: (data) => queryClient.setQueryData(key, data),
    onError: (e) => toast.error(e instanceof ApiError ? e.detail : "Couldn't change the database."),
  });
  const manage = can("terminal.open");
  const byKind = new Map(list.data?.map((status) => [status.kind, status]));
  const [target, setTarget] = useState<ConsoleTarget | null>(() => lastOpened.get(room.id) ?? null);
  const open = (next: ConsoleTarget | null) => {
    if (next) lastOpened.set(room.id, next);
    else lastOpened.delete(room.id);
    setTarget(next);
  };

  if (target) return <DatabaseConsole target={target} onBack={() => open(null)} onClose={close} openFile={openFile} />;
  return (
    <div className="@container flex h-full min-h-0 flex-col bg-background">
      <header className="flex h-10 shrink-0 items-center gap-2 border-b bg-chrome px-3">
        <ToolMark id="databases" />
        <h2 className="text-sm font-medium">Databases</h2>
        <Button variant="ghost" size="icon-sm" className="ml-auto" aria-label="Close" onClick={close}>
          <X />
        </Button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-4xl p-4">
          <p className="mb-4 max-w-prose text-sm text-muted-foreground">
            Start one, and code in this room&apos;s terminals and Run can use it at once: its address and password are already there as environment variables. Nothing outside the room can reach it. It sleeps when the room is idle and keeps its data.
          </p>
          {list.isPending ? (
            <div role="status" className="grid gap-3 @2xl:grid-cols-2" aria-label="Loading databases">
              {DATABASE_KINDS.map((kind) => (
                <Skeleton key={kind} className="h-24 w-full rounded-lg" />
              ))}
            </div>
          ) : list.isError ? (
            <LoadError message={list.error instanceof ApiError ? list.error.detail : "Couldn't load the databases."} retrying={list.isFetching} onRetry={() => void list.refetch()} />
          ) : (
            <ul className="grid items-start gap-3 @2xl:grid-cols-2">
              {DATABASE_KINDS.map((kind) => (
                <DatabaseCard
                  key={kind}
                  status={byKind.get(kind) ?? { kind, state: "off" }}
                  manage={manage}
                  busy={change.isPending && change.variables?.kind === kind}
                  onChange={(to) => change.mutate({ kind, to })}
                  onOpen={() => open({ kind })}
                />
              ))}
            </ul>
          )}
          {!can("code.run") && <p className="mt-3 text-xs text-muted-foreground">People who can run code in this room see how to connect.</p>}
          <DatabaseFiles onOpen={open} />
        </div>
      </div>
    </div>
  );
}

function DatabaseCard({ status, manage, busy, onChange, onOpen }: { status: DatabaseStatus; manage: boolean; busy: boolean; onChange: (to: Change) => void; onOpen: () => void }) {
  const info = DATABASES[status.kind];
  const { icon, tone, purpose } = ENGINES[status.kind];
  const state = STATE[status.state];
  const live = status.state === "running" || status.state === "starting";
  return (
    <li aria-label={info.name} className={cn("min-w-0 rounded-lg border bg-panel p-3", live && "@2xl:col-span-2")}>
      <div className="flex flex-wrap items-start gap-3">
        <IconTile icon={icon} tone={tone} />
        <div className="min-w-0 flex-1 basis-44">
          <h3 className="text-sm font-medium">{info.name}</h3>
          <p className="text-xs text-pretty text-muted-foreground">{purpose}</p>
          <p className="mt-1.5 flex items-center gap-1.5 text-xs">
            <span aria-hidden className={cn("size-2 shrink-0 rounded-full motion-reduce:animate-none", state.dot)} />
            <span>
              {state.label}
              {status.state === "starting" && status.detail ? `: ${status.detail}` : ""}
            </span>
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {status.state === "running" && (
            <Button size="sm" onClick={onOpen}>
              <Table2 /> Open
            </Button>
          )}
          {manage && (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => onChange(live ? "stop" : "start")}>
              {busy ? <Loader2 className="animate-spin" /> : live ? <Square /> : <Play />}
              {live ? "Stop" : "Start"}
            </Button>
          )}
          {manage && status.state !== "off" && (
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={`Delete ${info.name} and its data`}
              title="Delete it and its data"
              disabled={busy}
              onClick={() => {
                if (window.confirm(`Delete ${info.name} and all its data? This can't be undone.`)) onChange("delete");
              }}
            >
              <Trash2 />
            </Button>
          )}
        </div>
      </div>
      {status.state === "failed" && status.detail && (
        <p role="alert" className="mt-2 flex items-start gap-1.5 text-xs text-destructive">
          <TriangleAlert aria-hidden className="mt-px size-3.5 shrink-0" /> {status.detail}
        </p>
      )}
      {live && status.connection && <ConnectionDetails kind={status.kind} connection={status.connection} terminal={info.terminal} />}
    </li>
  );
}

function ConnectionDetails({ kind, connection, terminal }: { kind: DatabaseKind; connection: DatabaseConnection; terminal: string }) {
  const masked = connection.url.replace(connection.password, "••••••");
  const row = "flex min-w-0 items-center gap-1 font-mono";
  return (
    <div className="mt-3 border-t pt-3">
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4 gap-y-1 text-xs @max-md:grid-cols-1">
        <dt className="text-muted-foreground">In code</dt>
        <dd className={cn(row, "flex-wrap")}>
          {connection.env.map((name) => (
            <span key={name} className="rounded-sm bg-muted px-1.5 py-0.5">{`$${name}`}</span>
          ))}
          <CodeExamples kind={kind} />
        </dd>
        <dt className="text-muted-foreground">In a terminal</dt>
        <dd className={row}>
          <span className="truncate">{terminal}</span>
          <CopyButton text={terminal} label="Copy the command" />
        </dd>
        <dt className="text-muted-foreground">URL</dt>
        <dd className={row}>
          <span className="truncate">{masked}</span>
          <CopyButton text={connection.url} label="Copy the URL" />
        </dd>
        <dt className="text-muted-foreground">Address</dt>
        <dd className={cn(row, "flex-wrap")}>
          <span>
            {connection.host}:{connection.port}
            <span className="font-sans text-muted-foreground">
              {" "}
              · user {connection.user} · database {connection.database}
            </span>
          </span>
          <CopyButton text={connection.password} label="Copy the password" />
        </dd>
      </dl>
    </div>
  );
}

/** A program that connects, to copy into a file. */
function CodeExamples({ kind }: { kind: DatabaseKind }) {
  const examples = snippetsFor(kind);
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button size="xs" variant="ghost" className="font-sans">
          <Code2 /> Example code
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[min(34rem,calc(100vw-1rem))] p-3">
        <Tabs defaultValue="node">
          <TabsList aria-label="Language" className="h-8">
            {examples.map((example) => (
              <TabsTrigger key={example.id} value={example.id} className="text-xs">
                {example.label}
              </TabsTrigger>
            ))}
          </TabsList>
          {examples.map((example) => (
            <TabsContent key={example.id} value={example.id} className="grid min-w-0 gap-2 text-xs">
              {[
                { id: "install", title: "First, in a terminal", text: example.install, copy: "Copy the install command" },
                { id: "code", title: "Then, in your code", text: example.code, copy: "Copy the code" },
              ].map((part) => (
                <div key={part.id} className="min-w-0">
                  <div className="flex items-center justify-between text-muted-foreground">
                    <h4>{part.title}</h4>
                    <CopyButton text={part.text} label={part.copy} />
                  </div>
                  <pre tabIndex={0} aria-label={part.title} role="region" className="max-h-64 overflow-auto rounded-md border bg-muted/30 p-2 font-mono outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    {part.text}
                  </pre>
                </div>
              ))}
            </TabsContent>
          ))}
          <p className="text-xs text-muted-foreground">If the install is refused, the room&apos;s owner can allow installs in the Ports panel.</p>
        </Tabs>
      </PopoverContent>
    </Popover>
  );
}

function CopyButton({ text, label }: { text: string; label: string }) {
  return (
    <Button
      size="icon-xs"
      variant="ghost"
      aria-label={label}
      title={label}
      onClick={async () => {
        if (await copyText(text).catch(() => false)) toast.success("Copied");
        else toast.error("Couldn't copy.");
      }}
    >
      <Copy />
    </Button>
  );
}

/**
 * The room's database files, found in its sandbox: SQLite's (Django's db.sqlite3, an
 * app's own) and DuckDB's by their headers, and its CSV, Parquet and JSON files, which
 * DuckDB queries by path.
 */
function DatabaseFiles({ onOpen }: { onOpen: (target: ConsoleTarget) => void }) {
  const { room } = useRoom();
  // Looking means walking the sandbox's files: on opening the tool, and when asked.
  const sqlite = useQuery({
    queryKey: ["sqlite-files", room.id],
    queryFn: () => api<SqliteFile[]>(`/api/rooms/${room.id}/sqlite`),
    staleTime: 30_000,
  });
  const duckdb = useQuery({
    queryKey: ["duckdb-files", room.id],
    queryFn: () => api<DuckdbListing>(`/api/rooms/${room.id}/duckdb`),
    staleTime: 30_000,
  });
  const files = [...(sqlite.data ?? []).map((file) => ({ ...file, engine: "sqlite" as const })), ...(duckdb.data?.files ?? []).map((file) => ({ ...file, engine: "duckdb" as const }))].sort((a, b) => a.path.localeCompare(b.path));
  const error = sqlite.error ?? duckdb.error;
  const data = duckdb.data?.data.length ?? 0;
  const looking = sqlite.isFetching || duckdb.isFetching;
  const again = () => {
    void sqlite.refetch();
    void duckdb.refetch();
  };
  return (
    <section className="mt-8" aria-label="Database files">
      <div className="mb-2 flex items-start gap-2">
        <div>
          <h3 className="text-sm font-medium">Database files</h3>
          <p className="text-xs text-muted-foreground">No server needed: opened as they are in the sandbox.</p>
        </div>
        <Button variant="ghost" size="icon-xs" className="ml-auto" aria-label="Look for database files again" title="Look again" onClick={again}>
          <RefreshCw className={cn(looking && "animate-spin")} />
        </Button>
      </div>
      {sqlite.isPending || duckdb.isPending ? (
        <p role="status" className="text-xs text-muted-foreground">
          Looking in the sandbox…
        </p>
      ) : error ? (
        <LoadError message={error instanceof ApiError ? error.detail : "Couldn't look for them."} retrying={looking} onRetry={again} />
      ) : (
        <ul className="divide-y rounded-lg border bg-panel text-sm">
          <li className="flex items-center gap-3 px-3 py-2" aria-label="The room's data files">
            <IconTile icon={DATA_FILES_ICON} tone="green" size="sm" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-xs font-medium">The room&apos;s data files</span>
              <span className="block text-xs text-muted-foreground">
                {data} {data === 1 ? "file" : "files"}: CSV, Parquet and JSON, queried with DuckDB
              </span>
            </span>
            <Button size="xs" variant="outline" onClick={() => onOpen({ duckdb: null })}>
              <Table2 /> Open
            </Button>
          </li>
          {files.map((file) => (
            <li key={file.path} className="flex items-center gap-3 px-3 py-2" aria-label={file.path}>
              <IconTile icon={ENGINES[file.engine].icon} tone={ENGINES[file.engine].tone} size="sm" />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-mono text-xs font-medium" title={file.path}>
                  {file.path}
                </span>
                <span className="block text-xs text-muted-foreground">
                  {ENGINES[file.engine].name} · {formatBytes(file.bytes)}
                </span>
              </span>
              <Button size="xs" variant="outline" onClick={() => onOpen(file.engine === "sqlite" ? { sqlite: file.path } : { duckdb: file.path })}>
                <Table2 /> Open
              </Button>
            </li>
          ))}
          {files.length === 0 && <li className="px-3 py-2 text-xs text-muted-foreground">No SQLite or DuckDB files yet. An app makes one when it first saves (Django&apos;s db.sqlite3, for one).</li>}
        </ul>
      )}
    </section>
  );
}
