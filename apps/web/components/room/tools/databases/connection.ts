/** One database as the console sees it, whichever kind it is: a server of the room's, one of its SQLite or DuckDB files, or DuckDB over its data files. */
import type { DatabaseKind, DatabaseSchema, DatabaseTable, MeaningInput, MeaningProgress, NearestInput, NearestResult, QueryResult, RowChange, RowChangeResult, TableView } from "@codechatter/contracts";

import { api } from "@/lib/api";

import { ENGINES, type Engine } from "./engines";

export type ConsoleTarget = { kind: DatabaseKind } | { sqlite: string } | { duckdb: string | null };
export type TableRef = Pick<DatabaseTable, "name" | "schema">;

export type Connection = {
  /** Unique in the room; keys what's remembered about it. */
  id: string;
  engine: Engine;
  title: string;
  /** The file it is, for a SQLite or DuckDB file. */
  path: string | null;
  /** DuckDB over the room's CSV, Parquet and JSON files: they can be read, not changed. */
  dataFiles: boolean;
  listName: string;
  schema: () => Promise<DatabaseSchema>;
  rows: (table: TableRef, view: TableView) => Promise<QueryResult>;
  query: (text: string) => Promise<QueryResult>;
  change: (table: TableRef, change: RowChange) => Promise<RowChangeResult>;
  /** Links that download: a whole table, and a backup of all of it. */
  exportUrl: (table: TableRef, view: TableView) => string;
  backupUrl: string | null;
  /** Where a file to load is sent, and how one of the room's files is named there. Null when it can't load any. */
  load: { url: `/api/${string}`; fromRoom: (path: string) => `/api/${string}` } | null;
  resetUrl: `/api/${string}` | null;
  /** Finding rows by what they mean, and one round of reading a table's text for it. PostgreSQL only. */
  meaning: {
    nearest: (table: TableRef, view: Pick<NearestInput, "near" | "offset" | "filters">) => Promise<NearestResult>;
    read: (table: TableRef, input: Pick<MeaningInput, "column" | "again">, signal: AbortSignal) => Promise<MeaningProgress>;
  } | null;
};

export function connect(roomId: string, target: ConsoleTarget): Connection {
  const named = (table: TableRef) => ({ name: table.name, ...(table.schema && { schema: table.schema }) });
  const link = (base: string, view: object) => `${base}/export?view=${encodeURIComponent(JSON.stringify(view))}`;
  if ("kind" in target) {
    const base = `/api/rooms/${roomId}/databases/${target.kind}` as const;
    return {
      id: target.kind,
      engine: target.kind,
      title: ENGINES[target.kind].name,
      path: null,
      dataFiles: false,
      listName: ENGINES[target.kind].things.many,
      schema: () => api(`${base}/schema`),
      rows: (table, view) => api(`${base}/preview`, { method: "POST", json: { ...named(table), ...view } }),
      query: (query) => api(`${base}/query`, { method: "POST", json: { query } }),
      change: (table, change) => api(`${base}/change`, { method: "POST", json: { ...named(table), change } }),
      exportUrl: (table, view) => link(base, { ...named(table), sort: view.sort, filters: view.filters }),
      backupUrl: `${base}/dump`,
      load: { url: `${base}/load`, fromRoom: (path) => `${base}/load?path=${encodeURIComponent(path)}` },
      resetUrl: `${base}/reset`,
      meaning:
        target.kind === "postgres"
          ? {
              nearest: (table, view) => api(`${base}/nearest`, { method: "POST", json: { ...named(table), ...view } }),
              read: (table, input, signal) => api(`${base}/meaning`, { method: "POST", json: { ...named(table), ...input }, signal }),
            }
          : null,
    };
  }
  const engine = "sqlite" in target ? "sqlite" : "duckdb";
  const path = "sqlite" in target ? target.sqlite : target.duckdb;
  const base = `/api/rooms/${roomId}/${engine}` as const;
  const at = path ? { path } : {};
  const into = `${base}/load?path=${encodeURIComponent(path ?? "")}` as const;
  return {
    id: `${engine}:${path ?? ""}`,
    engine,
    title: path ?? "The room's data files",
    path,
    dataFiles: path === null,
    listName: path === null ? "Data files" : "Tables",
    schema: () => api(`${base}/schema`, { method: "POST", json: at }),
    rows: (table, view) => api(`${base}/preview`, { method: "POST", json: { ...at, ...named(table), ...view } }),
    query: (query) => api(`${base}/query`, { method: "POST", json: { ...at, query } }),
    change: (table, change) => api(`${base}/change`, { method: "POST", json: { ...at, ...named(table), change } }),
    exportUrl: (table, view) => link(base, { ...at, ...named(table), sort: view.sort, filters: view.filters }),
    backupUrl: path ? `${base}/dump?path=${encodeURIComponent(path)}` : null,
    load: engine === "sqlite" ? { url: into, fromRoom: (file) => `${into}&file=${encodeURIComponent(file)}` } : null,
    resetUrl: null,
    meaning: null,
  };
}

export const sameTable = (a: TableRef, b: TableRef) => a.name === b.name && (a.schema ?? "") === (b.schema ?? "");
export const tableLabel = (table: TableRef) => (table.schema ? `${table.schema}.${table.name}` : table.name);
