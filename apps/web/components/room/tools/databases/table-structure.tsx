/** What a table is made of: its columns, indexes, and which tables point to it and are pointed to. */
"use client";

import type { DatabaseSchema, TableSchema } from "@codechatter/contracts";
import { KeyRound, Link2 } from "lucide-react";
import type { ReactNode } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

import { sameTable, tableLabel, type TableRef } from "./connection";
import type { Engine } from "./engines";

const HEAD = "border-b px-2 py-1 text-left font-medium text-muted-foreground";
const CELL = "border-b px-2 py-1 align-top";

type Props = { engine: Engine; table: TableSchema; schema: DatabaseSchema; onOpen: (table: TableRef) => void; /** What can be done to the whole table. */ actions?: ReactNode };

export function TableStructure({ engine, table, schema, onOpen, actions }: Props) {
  const pointing = schema.tables.flatMap((other) =>
    other.columns.filter((c) => c.references && sameTable({ name: c.references.table, ...(c.references.schema && { schema: c.references.schema }) }, table)).map((c) => ({ table: other, column: c.name })),
  );
  const mongo = engine === "mongo";
  return (
    <div className="grid content-start gap-6 overflow-auto p-3 text-xs">
      <section aria-label="Columns">
        <h3 className="mb-1.5 text-sm font-medium">{mongo ? "Fields" : "Columns"}</h3>
        {mongo && <p className="mb-2 text-muted-foreground">As found in the first 100 documents. Others may have more.</p>}
        <div className="overflow-x-auto rounded-md border">
          <table className="w-full min-w-md border-collapse">
            <thead className="bg-chrome">
              <tr>
                <th scope="col" className={HEAD}>Name</th>
                <th scope="col" className={HEAD}>Type</th>
                <th scope="col" className={HEAD}>{mongo ? "In every document" : "Can be NULL"}</th>
                {!mongo && <th scope="col" className={HEAD}>Default</th>}
                {!mongo && <th scope="col" className={HEAD}>Refers to</th>}
              </tr>
            </thead>
            <tbody className="font-mono [&_tr:last-child_td]:border-b-0">
              {table.columns.map((column) => (
                <tr key={column.name}>
                  <td className={CELL}>
                    <span className="flex items-center gap-1.5">
                      {column.name}
                      {column.key && <KeyRound aria-label="Primary key" className="size-3 shrink-0 text-tone-amber" />}
                    </span>
                  </td>
                  <td className={CELL}>{column.type}</td>
                  <td className={`${CELL} font-sans text-muted-foreground`}>{mongo ? (column.nullable ? "No" : "Yes") : column.nullable ? "Yes" : "No"}</td>
                  {!mongo && <td className={`${CELL} text-muted-foreground`}>{column.auto && !column.default ? <span className="font-sans">Filled in by the database</span> : (column.default ?? "")}</td>}
                  {!mongo && (
                    <td className={CELL}>
                      {column.references && (
                        <Button size="xs" variant="link" className="h-auto p-0 font-mono" onClick={() => onOpen({ name: column.references!.table, ...(column.references!.schema && { schema: column.references!.schema }) })}>
                          <Link2 /> {column.references.table}.{column.references.column}
                        </Button>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      {table.indexes.length > 0 && (
        <section aria-label="Indexes">
          <h3 className="mb-1.5 text-sm font-medium">Indexes</h3>
          <ul className="divide-y rounded-md border">
            {table.indexes.map((index) => (
              <li key={index.name} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-2 py-1.5">
                <span className="font-mono">{index.name}</span>
                <span className="font-mono text-muted-foreground">{index.columns}</span>
                {index.unique && <Badge variant="secondary">Unique</Badge>}
              </li>
            ))}
          </ul>
        </section>
      )}
      {pointing.length > 0 && (
        <section aria-label="Used by">
          <h3 className="mb-1.5 text-sm font-medium">Used by</h3>
          <ul className="flex flex-wrap gap-2">
            {pointing.map(({ table: other, column }) => (
              <li key={`${tableLabel(other)}.${column}`}>
                <Button size="xs" variant="outline" className="font-mono" onClick={() => onOpen(other)}>
                  <Link2 /> {tableLabel(other)}.{column}
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {actions && <div className="flex gap-2">{actions}</div>}
    </div>
  );
}
