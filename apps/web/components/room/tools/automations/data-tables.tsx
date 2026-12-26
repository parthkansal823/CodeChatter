/**
 * The room's data tables (n8n's Data Tables), in the Automations tool: the tables flows keep rows in between runs, with the Data table step. Make one,
 * give it typed columns, and see, add, change and remove its rows; rename it or remove it. What's kept, and its rules, are the sandbox's
 * (sandbox/image/automation/tables.mjs), so a value that isn't its column's is refused here as in a flow.
 */
"use client";

import { DATA_TABLE_TYPES, type AutomationDataTable, type AutomationDataTableRow, type AutomationInput, type DataTableType } from "@codechatter/contracts";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Table2, Trash2, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { LoadError } from "@/components/room/load-error";
import { useRoom } from "@/components/room/room-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ApiError } from "@/lib/api";
import { cn } from "@/lib/utils";

type Ask = <T>(input: AutomationInput) => Promise<T>;
type Rows = { table: AutomationDataTable; total: number; rows: AutomationDataTableRow[] };

const PAGE = 100;
const TYPE_WORDS: Record<DataTableType, string> = { text: "Text", number: "Number", boolean: "True or false", date: "Date" };
const select = "h-7 rounded-md border bg-background px-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring";
const failure = (error: unknown) => (error instanceof ApiError ? error.message : "Couldn't reach the server. Try again.");
const shownValue = (value: unknown) => (value === null || value === undefined ? "" : String(value));

/** A cell, changed in place: saved when you leave it or press Enter, put back as it was if it's refused. */
function Cell({ row, column, onSave }: { row: AutomationDataTableRow; column: { name: string; type: DataTableType }; onSave: (value: string | null) => Promise<boolean> }) {
  const [typed, setTyped] = useState<string | null>(null);
  const value = typed ?? shownValue(row[column.name]);
  const label = `${column.name} of row ${row.id}`;
  const save = async (next: string) => {
    if (next === shownValue(row[column.name])) return setTyped(null);
    if (await onSave(next === "" ? null : next)) setTyped(null);
  };
  if (column.type === "boolean") {
    return (
      <select aria-label={label} className={cn(select, "w-full")} value={value} onChange={(event) => void save(event.target.value)}>
        <option value="">–</option>
        <option value="true">true</option>
        <option value="false">false</option>
      </select>
    );
  }
  return (
    <Input
      aria-label={label}
      className={cn("h-7 min-w-24 text-xs md:text-xs", column.type === "number" && "text-right tabular-nums", column.type === "date" && "font-mono")}
      inputMode={column.type === "number" ? "decimal" : undefined}
      // An empty cell says so, rather than showing an example that could pass for a value; a date's form is in its tooltip.
      placeholder="–"
      title={column.type === "date" ? "A date and time, such as 2026-12-01T10:00:00Z" : undefined}
      value={value}
      onChange={(event) => setTyped(event.target.value)}
      onBlur={() => void save(value)}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
        if (event.key === "Escape") setTyped(null);
      }}
    />
  );
}

function TableView({ table, ask, onGone }: { table: AutomationDataTable; ask: Ask; onGone: () => void }) {
  const { room } = useRoom();
  const queryClient = useQueryClient();
  const [offset, setOffset] = useState(0);
  const [column, setColumn] = useState({ name: "", type: "text" as DataTableType });
  const [naming, setNaming] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const key = ["automations", room.id, "data-table", table.id, offset];
  const rows = useQuery({ queryKey: key, queryFn: () => ask<Rows>({ op: "tables", action: "rows", table: table.id, limit: PAGE, offset }), retry: false });
  const refresh = () => Promise.all([queryClient.invalidateQueries({ queryKey: ["automations", room.id, "data-table", table.id] }), queryClient.invalidateQueries({ queryKey: ["automations", room.id, "data-tables"] })]);
  const act = async (work: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await work();
      await refresh();
      return true;
    } catch (error) {
      toast.error(failure(error));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const total = rows.data?.total ?? table.rows;
  const columns = rows.data?.table.columns ?? table.columns;

  return (
    <section aria-label={`Table ${table.name}`} className="grid min-h-0 content-start gap-3 overflow-auto p-4">
      <div className="flex flex-wrap items-center gap-2">
        {naming === null ? (
          <h3 className="text-[13px] font-medium">{table.name}</h3>
        ) : (
          <form
            className="flex gap-1"
            onSubmit={(event) => {
              event.preventDefault();
              void act(() => ask({ op: "tables", action: "rename", table: table.id, name: naming })).then((done) => done && setNaming(null));
            }}
          >
            <Input aria-label="The table's new name" className="h-7 w-56 text-xs md:text-xs" maxLength={60} value={naming} onChange={(event) => setNaming(event.target.value)} />
            <Button type="submit" size="xs" disabled={busy || !naming.trim()}>
              Rename
            </Button>
            <Button type="button" size="xs" variant="ghost" onClick={() => setNaming(null)}>
              Cancel
            </Button>
          </form>
        )}
        <span className="text-muted-foreground">
          {total.toLocaleString("en")} {total === 1 ? "row" : "rows"}. A flow uses it by its name, in a Data table step.
        </span>
        <div className="ml-auto flex gap-1">
          {naming === null && (
            <Button size="xs" variant="ghost" onClick={() => setNaming(table.name)}>
              Rename
            </Button>
          )}
          <Button size="xs" variant="ghost" aria-expanded={confirming} onClick={() => setConfirming(!confirming)}>
            <Trash2 /> Remove the table
          </Button>
        </div>
      </div>
      {confirming && (
        <div role="group" aria-label="Are you sure?" className="grid gap-1 rounded-md bg-chrome p-2">
          <p>
            Its {total.toLocaleString("en")} {total === 1 ? "row goes" : "rows go"} with it, and flows that use {table.name} then fail at that step, saying so.
          </p>
          <div className="flex gap-1">
            <Button size="xs" variant="destructive" disabled={busy} onClick={() => void act(() => ask({ op: "tables", action: "remove", table: table.id })).then((done) => done && onGone())}>
              Remove it
            </Button>
            <Button size="xs" variant="ghost" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
          </div>
        </div>
      )}

      <section aria-label="Its columns" className="grid gap-1.5">
        <h4 className="font-medium">Columns</h4>
        <ul className="flex flex-wrap gap-1">
          {columns.map((each) => (
            <li key={each.name} className="flex h-6 items-center gap-1 rounded-sm border pl-1.5 pr-0.5">
              <span className="font-mono">{each.name}</span>
              <span className="text-muted-foreground">{TYPE_WORDS[each.type]}</span>
              <button
                type="button"
                aria-label={`Remove the column ${each.name}`}
                title="Remove the column, and what rows have in it"
                disabled={busy}
                className="grid size-5 place-items-center rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => void act(() => ask({ op: "tables", action: "remove-column", table: table.id, column: each.name }))}
              >
                <X className="size-3" />
              </button>
            </li>
          ))}
          {!columns.length && <li className="text-muted-foreground">No columns yet: add one, then rows.</li>}
        </ul>
        <form
          className="flex flex-wrap items-center gap-1"
          onSubmit={(event) => {
            event.preventDefault();
            void act(() => ask({ op: "tables", action: "add-column", table: table.id, column })).then((done) => done && setColumn({ name: "", type: column.type }));
          }}
        >
          <Input aria-label="A new column's name" className="h-7 w-44 font-mono text-xs md:text-xs" maxLength={40} placeholder="status" value={column.name} onChange={(event) => setColumn({ ...column, name: event.target.value })} />
          <select aria-label="Its kind" className={select} value={column.type} onChange={(event) => setColumn({ ...column, type: event.target.value as DataTableType })}>
            {DATA_TABLE_TYPES.map((type) => (
              <option key={type} value={type}>
                {TYPE_WORDS[type]}
              </option>
            ))}
          </select>
          <Button type="submit" size="xs" variant="outline" disabled={busy || !column.name.trim()}>
            <Plus /> Add a column
          </Button>
        </form>
      </section>

      <section aria-label="Its rows" className="grid gap-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <h4 className="font-medium">Rows</h4>
          <Button size="xs" variant="outline" disabled={busy || !columns.length} onClick={() => void act(() => ask({ op: "tables", action: "add-rows", table: table.id, rows: [{}] }))}>
            <Plus /> Add a row
          </Button>
          {total > PAGE && (
            <div className="ml-auto flex items-center gap-1">
              <span role="status" className="text-muted-foreground">
                {offset + 1}–{Math.min(offset + PAGE, total)} of {total.toLocaleString("en")}
              </span>
              <Button size="xs" variant="ghost" disabled={offset === 0} onClick={() => setOffset(Math.max(offset - PAGE, 0))}>
                Earlier
              </Button>
              <Button size="xs" variant="ghost" disabled={offset + PAGE >= total} onClick={() => setOffset(offset + PAGE)}>
                Later
              </Button>
            </div>
          )}
        </div>
        {rows.isPending ? (
          <p className="text-muted-foreground">Reading the rows…</p>
        ) : rows.isError ? (
          <p role="alert" className="text-destructive">
            {failure(rows.error)}
          </p>
        ) : !rows.data.rows.length ? (
          <p className="text-muted-foreground">No rows yet: add one here, or with a flow&apos;s Data table step.</p>
        ) : (
          <div className="overflow-x-auto rounded-md border">
            <table className="w-full border-collapse">
              <thead className="bg-chrome">
                <tr>
                  <th scope="col" className="px-2 py-1 text-left font-medium">
                    Row
                  </th>
                  {columns.map((each) => (
                    <th key={each.name} scope="col" className="px-2 py-1 text-left font-mono font-medium">
                      {each.name}
                    </th>
                  ))}
                  <th scope="col" className="px-2 py-1 text-left font-medium">
                    Changed
                  </th>
                  <th scope="col" className="px-2 py-1">
                    <span className="sr-only">Remove</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.data.rows.map((row) => (
                  <tr key={row.id} className="border-t">
                    <th scope="row" className="px-2 py-1 text-left font-normal tabular-nums text-muted-foreground">
                      {row.id}
                    </th>
                    {columns.map((each) => (
                      <td key={each.name} className="px-1 py-0.5">
                        <Cell row={row} column={each} onSave={(value) => act(() => ask({ op: "tables", action: "change-row", table: table.id, rowId: row.id, values: { [each.name]: value } }))} />
                      </td>
                    ))}
                    <td className="px-2 py-1 whitespace-nowrap text-muted-foreground">{new Date(row.updatedAt).toLocaleString([], { dateStyle: "short", timeStyle: "short" })}</td>
                    <td className="px-1 py-0.5">
                      <Button size="icon-xs" variant="ghost" aria-label={`Remove row ${row.id}`} title="Remove the row" disabled={busy} onClick={() => void act(() => ask({ op: "tables", action: "remove-rows", table: table.id, rowIds: [row.id] }))}>
                        <Trash2 />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </section>
  );
}

export function DataTablesView({ ask }: { ask: Ask }) {
  const { room } = useRoom();
  const queryClient = useQueryClient();
  const list = useQuery({ queryKey: ["automations", room.id, "data-tables"], queryFn: () => ask<{ tables: AutomationDataTable[] }>({ op: "tables", action: "list" }), retry: false });
  const [chosenId, setChosenId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const all = list.data?.tables ?? [];
  const chosen = all.find((table) => table.id === chosenId) ?? all[0] ?? null;

  const create = async () => {
    setBusy(true);
    try {
      const made = await ask<{ table: AutomationDataTable }>({ op: "tables", action: "create", name: name.trim(), columns: [] });
      await queryClient.invalidateQueries({ queryKey: ["automations", room.id, "data-tables"] });
      setChosenId(made.table.id);
      setName("");
    } catch (error) {
      toast.error(failure(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label="Data tables" className="grid min-h-0 flex-1 grid-rows-[auto_1fr] text-xs md:grid-cols-[15rem_1fr] md:grid-rows-1">
      <nav aria-label="The room's data tables" className="grid min-h-0 content-start gap-2 overflow-auto border-b p-2 md:border-r md:border-b-0">
        <h3 className="px-1 text-[13px] font-medium">Data tables</h3>
        <p className="px-1 text-muted-foreground">Rows flows keep between runs, with the Data table step. Kept in the room&apos;s sandbox, not its files.</p>
        <form
          className="flex gap-1 px-1"
          onSubmit={(event) => {
            event.preventDefault();
            void create();
          }}
        >
          <Input aria-label="A new table's name" className="h-7 text-xs md:text-xs" maxLength={60} placeholder="Deploys" value={name} onChange={(event) => setName(event.target.value)} />
          <Button type="submit" size="xs" disabled={busy || !name.trim()}>
            <Plus /> New
          </Button>
        </form>
        {list.isPending ? (
          <p className="px-1 text-muted-foreground">Reading the tables…</p>
        ) : list.isError ? (
          <LoadError message={failure(list.error)} retrying={list.isFetching} onRetry={() => void list.refetch()} className="px-1" />
        ) : !all.length ? (
          <p className="px-1 text-muted-foreground">No tables yet.</p>
        ) : (
          <ul className="grid gap-0.5">
            {all.map((table) => (
              <li key={table.id}>
                <button type="button" aria-current={chosen?.id === table.id ? "true" : undefined} className={cn("flex w-full items-center gap-1.5 rounded-sm px-1.5 py-1 text-left outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring", chosen?.id === table.id && "bg-accent")} onClick={() => setChosenId(table.id)}>
                  <Table2 className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="min-w-0 flex-1 truncate">{table.name}</span>
                  <span className="text-muted-foreground tabular-nums">{table.rows.toLocaleString("en")}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </nav>
      {chosen ? <TableView key={chosen.id} table={chosen} ask={ask} onGone={() => setChosenId(null)} /> : <div />}
    </section>
  );
}
