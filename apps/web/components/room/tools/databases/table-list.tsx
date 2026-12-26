/** The list beside the console: the database's tables (collections, keys, data files) to search, open, and unfold into their columns. */
"use client";

import type { DatabaseSchema, TableSchema } from "@codechatter/contracts";
import { ChevronRight, Eye, KeyRound, Plus, RefreshCw, Search, Table2 } from "lucide-react";
import { useDeferredValue, useState } from "react";

import { FileIcon } from "@/components/room/file-icon";
import { LoadError } from "@/components/room/load-error";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

import { type Connection, sameTable, tableLabel, type TableRef } from "./connection";
import { ENGINES, shortType } from "./engines";

/** Fewer than this are seen at a glance. */
const WORTH_SEARCHING = 8;
const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });

type Props = {
  connection: Connection;
  schema: DatabaseSchema | undefined;
  error: string | null;
  fetching: boolean;
  selected: TableRef | null;
  onRefresh: () => void;
  onOpen: (table: TableRef) => void;
  /** Start one more table; null when this person or database can't. */
  onNew: (() => void) | null;
  className?: string;
};

export function TableList({ connection, schema, error, fetching, selected, onRefresh, onOpen, onNew, className }: Props) {
  const [search, setSearch] = useState("");
  const wanted = useDeferredValue(search.trim().toLowerCase());
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(new Set());
  const { listName } = connection;
  const all = schema?.tables ?? [];
  const byName = all.filter((table) => tableLabel(table).toLowerCase().includes(wanted));
  // A column's name finds its tables too, after the tables called that.
  const shown = wanted ? [...byName, ...all.filter((table) => !byName.includes(table) && table.columns.some((c) => c.name.toLowerCase().includes(wanted)))] : all;
  const toggle = (label: string) =>
    setUnfolded((now) => {
      const next = new Set(now);
      if (!next.delete(label)) next.add(label);
      return next;
    });
  return (
    <aside aria-label={listName} className={cn("flex min-h-0 flex-col bg-panel", className)}>
      <div className="flex h-9 shrink-0 items-center gap-0.5 pr-1 pl-3 text-xs font-medium">
        <h3>{listName}</h3>
        {all.length > 0 && <span className="ml-1.5 font-normal text-muted-foreground tabular-nums">{schema?.more ? `${all.length}+` : all.length}</span>}
        <div className="ml-auto flex">
          {onNew && (
            <Button variant="ghost" size="icon-xs" aria-label={`New ${ENGINES[connection.engine].things.one}`} title={`New ${ENGINES[connection.engine].things.one}`} onClick={onNew}>
              <Plus />
            </Button>
          )}
          <Button variant="ghost" size="icon-xs" aria-label={`Refresh ${listName.toLowerCase()}`} title={`Refresh ${listName.toLowerCase()}`} onClick={onRefresh}>
            <RefreshCw className={cn(fetching && "animate-spin")} />
          </Button>
        </div>
      </div>
      {(all.length >= WORTH_SEARCHING || search) && (
        <div className="relative mx-2 mb-1.5 shrink-0">
          <Search aria-hidden className="absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input type="search" aria-label={`Search ${listName.toLowerCase()}`} placeholder={connection.engine === "redis" ? "Search keys" : "Search tables and columns"} value={search} className="h-7 pl-7 text-xs" onChange={(e) => setSearch(e.target.value)} />
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto pb-2">
        {!schema && !error ? (
          <div role="status" aria-label={`Loading ${listName.toLowerCase()}`} className="grid gap-1.5 px-3 pt-1">
            <Skeleton className="h-5 w-full" />
            <Skeleton className="h-5 w-4/5" />
            <Skeleton className="h-5 w-2/3" />
          </div>
        ) : !schema ? (
          <div className="px-2">
            <LoadError message={error!} retrying={fetching} onRetry={onRefresh} />
          </div>
        ) : all.length === 0 ? (
          <p className="px-3 text-xs text-muted-foreground">None yet.</p>
        ) : shown.length === 0 ? (
          <p className="px-3 text-xs text-muted-foreground">Nothing is called that.</p>
        ) : (
          <ul>
            {shown.map((table) => (
              <TableItem key={tableLabel(table)} connection={connection} table={table} current={selected !== null && sameTable(selected, table)} open={unfolded.has(tableLabel(table))} onToggle={() => toggle(tableLabel(table))} onOpen={() => onOpen(table)} />
            ))}
          </ul>
        )}
        {schema?.more && <p className="px-3 pt-2 text-xs text-muted-foreground">There are more than the {all.length} listed. A query reaches them all.</p>}
      </div>
    </aside>
  );
}

function TableItem({ connection, table, current, open, onToggle, onOpen }: { connection: Connection; table: TableSchema; current: boolean; open: boolean; onToggle: () => void; onOpen: () => void }) {
  const label = tableLabel(table);
  const redis = connection.engine === "redis";
  const view = table.detail === "view";
  return (
    <li>
      <div className={cn("group/table flex h-7 items-center pr-3 text-xs hover:bg-accent", current && "bg-selected font-medium")}>
        {redis ? (
          <span className="w-3" />
        ) : (
          <button
            type="button"
            aria-label={`Columns of ${label}`}
            aria-expanded={open}
            className="grid h-7 w-6 shrink-0 place-items-center text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            onClick={onToggle}
          >
            <ChevronRight aria-hidden className={cn("size-3.5 transition-transform motion-reduce:transition-none", open && "rotate-90")} />
          </button>
        )}
        <button type="button" aria-label={label} aria-current={current || undefined} title={label} className="flex h-7 min-w-0 flex-1 items-center gap-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset" onClick={onOpen}>
          {connection.dataFiles ? <FileIcon name={table.name} /> : redis ? null : view ? <Eye aria-hidden className="size-3.5 shrink-0 text-muted-foreground" /> : <Table2 aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />}
          <span className="truncate font-mono">
            {table.schema && <span className="text-muted-foreground">{table.schema}.</span>}
            {table.name}
          </span>
        </button>
        <span aria-hidden className="shrink-0 pl-2 font-normal text-muted-foreground tabular-nums">
          {redis ? table.detail : view ? "view" : table.rows === null ? "" : `${table.about ? "~" : ""}${compact.format(table.rows)}`}
        </span>
      </div>
      {open && (
        <ul aria-label={`Columns of ${label}`} className="pb-1">
          {table.columns.map((column) => (
            <li key={column.name} className="flex h-6 items-center gap-1.5 pr-3 pl-9 font-mono text-xs">
              <span className="truncate">{column.name}</span>
              {column.key && <KeyRound aria-label="Primary key" className="size-3 shrink-0 text-tone-amber" />}
              <span className="ml-auto max-w-[50%] shrink-0 truncate text-muted-foreground" title={column.type}>
                {shortType(column.type)}
              </span>
            </li>
          ))}
          {table.columns.length === 0 && <li className="h-6 pl-9 text-xs text-muted-foreground">Nothing in it yet</li>}
        </ul>
      )}
    </li>
  );
}
