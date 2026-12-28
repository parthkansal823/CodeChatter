/** A table's rows, a page at a time: sorted by a click on a column, filtered, followed to the rows they refer to, and changed where the table has a primary key to find them by. */
"use client";

import { PREVIEW_ROWS, type QueryResult, type RowChange, type TableColumn, type TableFilter, type TableSchema, type TableView } from "@codechatter/contracts";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, ArrowUpRight, ChevronLeft, ChevronRight, Download, KeyRound, Maximize2, Pencil, Plus, RefreshCw, SquareTerminal, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { useRoom } from "@/components/room/room-context";
import { ExplainDataButton } from "@/components/room/tools/ai/explain-data";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError } from "@/lib/api";
import { cn } from "@/lib/utils";

import { CellValue } from "./cell-value";
import { type Connection, tableLabel, type TableRef } from "./connection";
import { shortType } from "./engines";
import { FilterBar } from "./filter-bar";
import { isVector, shortVector, textBehind } from "./meaning";
import { MeaningSearch, type Near } from "./meaning-search";
import { numberColumns } from "./result-export";
import { duration, plural } from "./results";
import { RowDialog, TextDialog, type RowValues } from "./row-dialog";
import { useReading } from "./use-reading";

export type RowsView = { offset: number; sort: { column: string; desc: boolean }[] | null; filters: TableFilter[]; /** Closest first to what's looked for, instead of sorted. */ near: Near | null };
export const FIRST_PAGE: RowsView = { offset: 0, sort: null, filters: [], near: null };

type Props = {
  connection: Connection;
  table: TableSchema;
  view: RowsView;
  onView: (view: RowsView) => void;
  /** Open another table, on the rows a value refers to. */
  onFollow: (table: TableRef, filters: TableFilter[]) => void;
  /** Put a query in the editor. */
  onQuery: ((text: string) => void) | null;
  /** Rows were added or deleted: the counts beside the tables are old. */
  onChanged: () => void | Promise<unknown>;
};

const said = (error: unknown) => (error instanceof ApiError ? error.detail : "Couldn't reach the database.");

export function TableRows({ connection, table, view, onView, onFollow, onQuery, onChanged }: Props) {
  const { room, can } = useRoom();
  const { engine, dataFiles } = connection;
  const mongo = engine === "mongo";
  const redis = engine === "redis";
  const keys = table.columns.filter((c) => c.key).map((c) => c.name);
  // Without an order a database may give the rows in any, and a changed row jumps: by its key, until someone chooses.
  const asked: TableView = {
    ...(view.offset > 0 && { offset: view.offset }),
    ...((view.sort ?? keys).length > 0 && { sort: view.sort ?? keys.map((column) => ({ column, desc: false })) }),
    ...(view.filters.length > 0 && { filters: view.filters }),
  };
  const near = connection.meaning ? view.near : null;
  const page = useQuery({
    queryKey: ["database-rows", room.id, connection.id, table.schema ?? "", table.name, near ? { near, offset: view.offset, filters: view.filters } : asked],
    queryFn: (): Promise<QueryResult & { waiting?: number }> =>
      near ? connection.meaning!.nearest(table, { near, ...(asked.offset && { offset: asked.offset }), ...(asked.filters && { filters: asked.filters }) }) : connection.rows(table, redis ? {} : asked),
    placeholderData: keepPreviousData,
    // Code in the sandbox and other people change rows too.
    staleTime: 0,
  });
  const [picked, setPicked] = useState<{ of: unknown; rows: Set<number> }>({ of: null, rows: new Set() });
  const [editing, setEditing] = useState<{ row: RowValues | null; start?: string } | null>(null);
  const [textEdit, setTextEdit] = useState<{ id: string | null; text: string } | null>(null);
  const reading = useReading(connection.meaning ? (input, signal) => connection.meaning!.read(table, input, signal) : null, onChanged);
  const read = async (column: string, again = false) => {
    const rows = await reading.start(column, again);
    if (rows !== null) toast.success(rows === 0 ? "Every row was read already" : `Read ${plural(rows, "row")}. Search them by meaning.`);
  };

  const answer = page.data;
  const set = answer?.results.find((result) => result.type === "rows");
  const note = answer?.results.find((result) => result.type === "message")?.text;
  const problem = page.isError ? said(page.error) : answer?.error;
  // An empty page of a SQL table still has its columns: MySQL's answer doesn't say them.
  const columns = set?.columns.length ? set.columns : table.columns.map((c) => c.name);
  const rows = set?.rows ?? [];
  const known = new Map(table.columns.map((c) => [c.name, c]));
  const numbers = numberColumns({ columns: set?.columns ?? [], rows: set?.rows ?? [] });
  const canChange = can("terminal.open") && !dataFiles && table.detail !== "view";
  // An interview's answers are the candidate's own, so its AI isn't here.
  const byMeaning = connection.meaning !== null && can("code.run") && can("room.chat") && room.kind !== "interview";
  /** The text the search is over, when it was made ready here. */
  const source = near && canChange ? textBehind(table.columns, near.column)?.name : undefined;
  const findable = mongo ? Boolean(set?.ids) || rows.length === 0 : keys.length > 0 && keys.every((key) => columns.includes(key));
  const editable = canChange && !redis && findable;
  // Ticks belong to the rows they were put on: a new page or an update starts without any.
  const ticked = picked.of === set ? picked.rows : new Set<number>();
  const tick = (row: number, on: boolean) => {
    const next = new Set(ticked);
    if (on) next.add(row);
    else next.delete(row);
    setPicked({ of: set, rows: next });
  };

  const change = async (what: RowChange, done: string): Promise<string | null> => {
    try {
      const { changed } = await connection.change(table, what);
      if (changed === 0) return "That row isn't there any more. Someone may have changed or deleted it.";
      toast.success(changed > 1 ? `${done}: ${plural(changed, "row")}` : done);
      void page.refetch();
      if (what.type !== "update") void onChanged();
      return null;
    } catch (error) {
      return said(error);
    }
  };
  /** A search's first column is how close each row is, which isn't the table's. */
  const own = near && set ? 1 : 0;
  const valuesOf = (row: number): RowValues => Object.fromEntries(columns.slice(own).map((name, i) => [name, rows[row]![i + own] ?? null]));
  const keyOf = (values: RowValues): RowValues => Object.fromEntries(keys.map((key) => [key, values[key] ?? null]));
  const openRow = async (index: number, start?: string) => {
    if (!mongo || !editable) return setEditing({ row: valuesOf(index), ...(start && { start }) });
    // A document is more than its cells: its types and what's nested in it. It's read again, whole.
    const id = set!.ids![index]!;
    try {
      const { results, error } = await connection.query(`db.getCollection(${JSON.stringify(table.name)}).findOne({ _id: EJSON.parse(${JSON.stringify(id)}) })`);
      const found = results.at(-1);
      if (error || found?.type !== "value" || found.text === "null") toast.error(error ?? "That document isn't there any more.");
      else setTextEdit({ id, text: found.text });
    } catch (error) {
      toast.error(said(error));
    }
  };
  const remove = async () => {
    const chosen = [...ticked].sort((a, b) => a - b);
    const what = mongo ? (chosen.length === 1 ? "document" : "documents") : chosen.length === 1 ? "row" : "rows";
    if (!window.confirm(`Delete ${chosen.length} ${what} from ${tableLabel(table)}? This can't be undone.`)) return;
    const failed = await change({ type: "delete", keys: chosen.map((row) => (mongo ? { _id: set!.ids![row]! } : keyOf(valuesOf(row)))) }, "Deleted");
    if (failed) toast.error(failed);
  };
  const sortBy = (column: string) => {
    const now = view.sort?.length === 1 && view.sort[0]!.column === column ? view.sort[0]! : null;
    // Up, down, then back to the table's own order.
    onView({ ...view, offset: 0, sort: !now ? [{ column, desc: false }] : now.desc ? null : [{ column, desc: true }] });
  };

  const from = view.offset + 1;
  const to = view.offset + rows.length;
  const total = view.filters.length === 0 && !near && table.rows !== null ? Math.max(table.rows, to) : null;
  const text = redis && set?.columns[0] === "Value" && note?.startsWith("string ") ? (rows[0]?.[0] ?? "") : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-9 shrink-0 flex-wrap items-center gap-1 border-b px-2 py-1">
        {redis ? <p className="mr-auto truncate font-mono text-xs text-muted-foreground">{note ?? table.name}</p> : <FilterBar columns={table.columns} filters={view.filters} onChange={(filters) => onView({ ...view, offset: 0, filters })} />}
        {byMeaning && (
          <MeaningSearch
            columns={table.columns}
            near={near}
            reading={reading.now}
            problem={reading.problem}
            canPrepare={canChange}
            onNear={(next) => onView({ ...view, offset: 0, near: next })}
            onRead={(column) => void read(column)}
            onStop={reading.stop}
          />
        )}
        <div className="ml-auto flex items-center gap-1">
          {ticked.size > 0 && (
            <Button size="xs" variant="outline" className="text-destructive" onClick={() => void remove()}>
              <Trash2 /> Delete {ticked.size}
            </Button>
          )}
          <Button size="icon-xs" variant="ghost" aria-label="Refresh the rows" title="Refresh the rows" onClick={() => void page.refetch()}>
            <RefreshCw className={cn(page.isFetching && "animate-spin")} />
          </Button>
          {onQuery && !redis && (
            <Button size="xs" variant="ghost" disabled={!answer?.query} onClick={() => onQuery(answer!.query!)}>
              <SquareTerminal /> <span className="@max-xl:sr-only">Open as a query</span>
            </Button>
          )}
          {can("code.run") && !redis && !near && (
            <Button asChild size="xs" variant="ghost">
              <a href={connection.exportUrl(table, asked)} download>
                <Download /> <span className="@max-xl:sr-only">{mongo ? "Download as JSON" : "Download as CSV"}</span>
              </a>
            </Button>
          )}
          {canChange && text !== null && (
            <Button size="xs" variant="outline" onClick={() => setTextEdit({ id: table.name, text })}>
              <Pencil /> Change
            </Button>
          )}
          {canChange && redis && set && (
            <Button
              size="xs"
              variant="outline"
              className="text-destructive"
              onClick={async () => {
                if (!window.confirm(`Delete the key ${table.name}? This can't be undone.`)) return;
                const failed = await change({ type: "delete", keys: [{ key: table.name }] }, "Deleted");
                if (failed) toast.error(failed);
              }}
            >
              <Trash2 /> Delete key
            </Button>
          )}
          {canChange && !redis && (
            <Button size="xs" variant="outline" onClick={() => (mongo ? setTextEdit({ id: null, text: "{\n  \n}" }) : setEditing({ row: null }))}>
              <Plus /> {mongo ? "Add document" : "Add row"}
            </Button>
          )}
        </div>
      </div>

      <div role="region" aria-label={`Rows of ${tableLabel(table)}`} tabIndex={0} className="min-h-0 flex-1 overflow-auto outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
        {problem ? (
          <div className="m-2 grid justify-items-start gap-2">
            <pre role="alert" className="w-full rounded-md border border-destructive/25 bg-destructive-soft p-2 font-mono text-xs whitespace-pre-wrap text-destructive">
              {problem}
            </pre>
            {source && !reading.now && page.error instanceof ApiError && page.error.status === 409 && (
              <Button size="xs" variant="outline" onClick={() => void read(source, true)}>
                <RefreshCw /> Read the rows again
              </Button>
            )}
          </div>
        ) : page.isPending ? (
          <div role="status" aria-label="Loading the rows" className="grid gap-2 p-3">
            <Skeleton className="h-5 w-full" />
            <Skeleton className="h-5 w-full" />
            <Skeleton className="h-5 w-2/3" />
          </div>
        ) : redis && !set ? (
          <p className="p-3 text-xs text-muted-foreground">{note}</p>
        ) : (
          <table className={cn("w-max min-w-full border-separate border-spacing-0 font-mono text-xs", page.isPlaceholderData && "opacity-60")}>
            <thead>
              <tr className="[&_th]:sticky [&_th]:top-0 [&_th]:z-10 [&_th]:border-b [&_th]:bg-chrome">
                {!redis && (
                  <th scope="col" className="w-px px-2 py-1 text-left font-medium">
                    <span className="sr-only">Row</span>
                    {editable && rows.length > 0 && (
                      <label className="grid size-6 place-items-center">
                        <Checkbox
                          aria-label="Select every row on this page"
                          checked={ticked.size === rows.length ? true : ticked.size > 0 ? "indeterminate" : false}
                          onCheckedChange={(on) => setPicked({ of: set, rows: new Set(on === true ? rows.keys() : []) })}
                        />
                      </label>
                    )}
                  </th>
                )}
                {columns.map((name, i) => (
                  <ColumnHead key={i} name={name} column={known.get(name)} right={numbers[i] === true} sorted={near ? undefined : view.sort?.find((s) => s.column === name)} onSort={redis || near ? null : () => sortBy(name)} />
                ))}
              </tr>
            </thead>
            <tbody className="[&_td]:h-6 [&_td]:border-b">
              {rows.map((row, r) => (
                <tr key={r} data-ticked={ticked.has(r) || undefined} className="group/row even:bg-muted/30 hover:bg-accent/60 data-ticked:bg-selected">
                  {!redis && (
                    <td className="px-2 whitespace-nowrap">
                      <span className="flex items-center gap-1">
                        {editable && (
                          <label className="grid size-6 place-items-center">
                            <Checkbox aria-label={`Select row ${from + r}`} checked={ticked.has(r)} onCheckedChange={(on) => tick(r, on === true)} />
                          </label>
                        )}
                        <Button size="icon-xs" variant="ghost" className="opacity-40 group-hover/row:opacity-100 focus-visible:opacity-100" aria-label={`${editable ? "Edit" : "Open"} row ${from + r}`} onClick={() => void openRow(r)}>
                          {editable ? <Pencil /> : <Maximize2 />}
                        </Button>
                      </span>
                    </td>
                  )}
                  {row.map((value, c) => {
                    const to = known.get(columns[c]!)?.references;
                    const vector = value !== null && isVector(known.get(columns[c]!)) ? shortVector(value) : null;
                    return (
                      <td key={c} title={vector ? `${vector.size} numbers` : (value ?? "NULL")} className={cn("max-w-80 px-2", numbers[c] && "text-right tabular-nums")} onDoubleClick={redis ? undefined : () => void openRow(r, columns[c])}>
                        <span className={cn("flex items-center gap-1", numbers[c] && "justify-end")}>
                          <span className="truncate">
                            {vector ? <span className="text-muted-foreground">{vector.start}</span> : <CellValue value={value} />}
                          </span>
                          {to && value !== null && (
                            <Button
                              size="icon-xs"
                              variant="ghost"
                              className="shrink-0 text-tone-blue"
                              aria-label={`Open ${to.table} where ${to.column} is ${value}`}
                              title={`Open this in ${to.table}`}
                              onClick={() => onFollow({ name: to.table, ...(to.schema && { schema: to.schema }) }, [{ column: to.column, op: "is", value }])}
                            >
                              <ArrowUpRight />
                            </Button>
                          )}
                        </span>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {!problem && !page.isPending && !redis && rows.length === 0 && (
          <p className="p-3 text-xs text-muted-foreground">{view.filters.length > 0 ? "No rows match these filters." : view.offset > 0 ? "No more rows." : near ? (answer?.waiting ? "No rows have been read yet." : "No rows here have text to search.") : mongo ? "No documents yet." : "No rows yet."}</p>
        )}
      </div>

      <footer className="flex min-h-8 shrink-0 flex-wrap items-center gap-2 border-t bg-chrome px-2 py-1 text-xs text-muted-foreground">
        <p className="tabular-nums">
          {rows.length === 0
            ? "0 rows"
            : view.offset === 0 && !set?.truncated
              ? plural(rows.length, "row")
              : `Rows ${from.toLocaleString("en")} to ${to.toLocaleString("en")}${total !== null ? ` of ${table.about ? "about " : ""}${total.toLocaleString("en")}` : ""}`}
          {answer && ` · ${duration(answer.ms)}`}
        </p>
        {near && Boolean(answer?.waiting) && !reading.now && (
          <p>
            {plural(answer!.waiting!, "row")} not read yet.{" "}
            {source && (
              <Button size="xs" variant="link" className="h-6 px-1" onClick={() => void read(source)}>
                Read {answer!.waiting === 1 ? "it" : "them"}
              </Button>
            )}
          </p>
        )}
        {canChange && !redis && !findable && <p>Without a primary key, rows are changed with a query.</p>}
        <div className="ml-auto flex items-center gap-1">
          {rows.length > 0 && !redis && <ExplainDataButton table={{ ...worded(columns, rows, known), source: "query", complete: !set?.truncated && view.offset === 0 }} />}
          {!redis && (view.offset > 0 || set?.truncated) && (
            <>
              <Button size="icon-xs" variant="ghost" aria-label="Earlier rows" disabled={view.offset === 0} onClick={() => onView({ ...view, offset: Math.max(0, view.offset - PREVIEW_ROWS) })}>
                <ChevronLeft />
              </Button>
              <Button size="icon-xs" variant="ghost" aria-label="Later rows" disabled={!set?.truncated} onClick={() => onView({ ...view, offset: view.offset + PREVIEW_ROWS })}>
                <ChevronRight />
              </Button>
            </>
          )}
        </div>
      </footer>

      {editing && (
        <RowDialog
          title={!editing.row ? `Add a row to ${tableLabel(table)}` : editable ? `Edit a row of ${tableLabel(table)}` : `A row of ${tableLabel(table)}`}
          columns={(editing.row ? columns.slice(own).map((name) => known.get(name) ?? { name, type: "", nullable: true }) : table.columns).filter((column) => !editable || !isVector(column) || !textBehind(table.columns, column.name))}
          row={editing.row}
          start={editing.start}
          editable={editing.row ? editable : canChange}
          onSave={(values) => change(editing.row ? { type: "update", key: keyOf(editing.row), values } : { type: "insert", values }, editing.row ? "Saved" : "Added")}
          onClose={() => setEditing(null)}
        />
      )}
      {textEdit && (
        <TextDialog
          title={redis ? `Change ${table.name}` : textEdit.id === null ? `Add a document to ${table.name}` : `Edit a document of ${table.name}`}
          note={redis ? "Its new value. An expiry it has stays." : 'As JSON. Dates and ids are written like { "$date": "2026-01-31T00:00:00Z" }.'}
          initial={textEdit.text}
          save={textEdit.id === null ? "Add document" : "Save"}
          onSave={(value) =>
            redis
              ? change({ type: "update", key: { key: table.name }, values: { value } }, "Saved")
              : change(textEdit.id === null ? { type: "insert", values: { document: value } } : { type: "update", key: { _id: textEdit.id }, values: { document: value } }, textEdit.id === null ? "Added" : "Saved")
          }
          onClose={() => setTextEdit(null)}
        />
      )}
    </div>
  );
}

/** A table without its vectors: nobody reads those, and they'd be most of what the AI is sent. */
function worded(columns: string[], rows: (string | null)[][], known: Map<string, TableColumn>) {
  const kept = columns.flatMap((name, i) => (isVector(known.get(name)) ? [] : [i]));
  return kept.length === columns.length ? { columns, rows } : { columns: kept.map((i) => columns[i]!), rows: rows.map((row) => kept.map((i) => row[i] ?? null)) };
}

function ColumnHead({ name, column, right, sorted, onSort }: { name: string; column: TableColumn | undefined; right: boolean; sorted: { desc: boolean } | undefined; onSort: (() => void) | null }) {
  const inside = (
    <>
      <span className="truncate">{name}</span>
      {column?.key && <KeyRound aria-label="Primary key" className="size-3 shrink-0 text-tone-amber" />}
      {column?.type && <span className="truncate font-normal text-muted-foreground">{shortType(column.type)}</span>}
      {sorted && (sorted.desc ? <ArrowDown aria-hidden className="size-3 shrink-0" /> : <ArrowUp aria-hidden className="size-3 shrink-0" />)}
    </>
  );
  return (
    <th scope="col" aria-sort={sorted ? (sorted.desc ? "descending" : "ascending") : undefined} className="max-w-80 p-0 font-medium">
      {onSort ? (
        <button type="button" title={`Sort by ${name}`} className={cn("flex h-7 w-full items-center gap-1.5 px-2 outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset", right && "justify-end")} onClick={onSort}>
          {inside}
        </button>
      ) : (
        <span className="flex h-7 items-center gap-1.5 px-2">{inside}</span>
      )}
    </th>
  );
}
