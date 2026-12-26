/** What a query answered: tables of rows to read, copy and download, statements' status, and errors in the database's own words. */
"use client";

import type { QueryResult, QueryResultSet } from "@codechatter/contracts";
import { ClipboardCopy, Download, Loader2, Sparkles, TriangleAlert } from "lucide-react";
import { useMemo } from "react";
import { toast } from "sonner";

import { downloadText } from "@/components/interviews/format";
import { ExplainDataButton } from "@/components/room/tools/ai/explain-data";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { copyText } from "@/lib/clipboard";
import { cn } from "@/lib/utils";

import { CellValue } from "./cell-value";
import { numberColumns, toCsv, toJson, toMarkdown, type ResultTable } from "./result-export";

export const plural = (count: number, one: string) => `${count.toLocaleString("en")} ${count === 1 ? one : `${one}s`}`;
export const duration = (ms: number) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);

export function Results({ result, busy, hint, onFix }: { result: QueryResult | null; busy: boolean; hint: string; onFix?: ((error: string) => void) | undefined }) {
  if (busy)
    return (
      <p role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
        <Loader2 className="size-3.5 animate-spin" /> Running
      </p>
    );
  if (!result) return <p className="text-xs text-muted-foreground">{hint}</p>;
  return (
    <div className="grid gap-3">
      {result.results.map((set, i) => (
        <ResultSet key={i} set={set} />
      ))}
      {result.error && (
        <div role="alert" className="flex items-start gap-2 rounded-md border border-destructive/25 bg-destructive-soft p-2 text-destructive">
          <TriangleAlert className="mt-px size-3.5 shrink-0" />
          <pre className="min-w-0 flex-1 overflow-x-auto font-mono text-xs whitespace-pre-wrap">{result.error}</pre>
          {onFix && (
            <Button size="xs" variant="outline" onClick={() => onFix(result.error!)}>
              <Sparkles /> Fix with AI
            </Button>
          )}
        </div>
      )}
      {!result.error && result.results.length === 0 && <p className="text-xs text-muted-foreground">Done.</p>}
      <p className="text-xs text-muted-foreground">{duration(result.ms)}</p>
    </div>
  );
}

function ResultSet({ set }: { set: QueryResultSet }) {
  if (set.type === "message") return <p className="font-mono text-xs text-muted-foreground">{set.text}</p>;
  if (set.type === "value") return <pre className="max-h-[60vh] overflow-auto rounded-md border bg-muted/30 p-2 font-mono text-xs">{set.text}</pre>;
  if (set.columns.length === 0) return <p className="text-xs text-muted-foreground">No rows.</p>;
  // A query plan is one column of indented lines: it reads as text, not as a table.
  if (set.columns.length === 1 && /plan|explain/i.test(set.columns[0]!))
    return <pre className="max-h-[60vh] overflow-auto rounded-md border bg-muted/30 p-2 font-mono text-xs">{set.rows.map((row) => row[0] ?? "").join("\n")}</pre>;
  return <RowsTable set={set} />;
}

function RowsTable({ set }: { set: Extract<QueryResultSet, { type: "rows" }> }) {
  const numbers = useMemo(() => numberColumns(set), [set]);
  // Only a few rows, with text laid out over lines (a plan drawn in boxes, a long note): shown as it is.
  const whole = set.rows.length <= 3;
  const count = plural(set.rows.length, "row");
  return (
    <div className="overflow-hidden rounded-md border">
      <div className="max-h-[60vh] overflow-auto">
        <table className="w-max min-w-full border-collapse font-mono text-xs">
          <thead className="sticky top-0 bg-chrome">
            <tr>
              {set.columns.map((column, i) => (
                <th key={i} scope="col" className={cn("border-b px-2 py-1 font-medium", numbers[i] ? "text-right" : "text-left")}>
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {set.rows.map((row, r) => (
              <tr key={r} className="even:bg-muted/30">
                {row.map((value, c) => (
                  <td key={c} title={value ?? "NULL"} className={cn("border-b px-2 py-1 align-top", whole ? "max-w-[60rem]" : "max-w-80 truncate", numbers[c] && "text-right tabular-nums")}>
                    <CellValue value={value} whole={whole} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t bg-chrome px-2 py-1 text-xs text-muted-foreground">
        <p className="mr-auto">{set.truncated ? `The first ${count}; there are more.` : count}</p>
        {set.rows.length > 0 && (
          <>
            <CopyRows table={set} />
            <ExplainDataButton table={{ columns: set.columns, rows: set.rows, source: "query", complete: !set.truncated }} />
          </>
        )}
      </div>
    </div>
  );
}

/** These rows as a file, or on the clipboard. */
function CopyRows({ table }: { table: ResultTable }) {
  const copy = async (text: string) => {
    if (await copyText(text).catch(() => false)) toast.success("Copied");
    else toast.error("Couldn't copy.");
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="xs" variant="ghost">
          <Download /> Save rows
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => downloadText("result.csv", toCsv(table), "text/csv")}>
          <Download /> Download as CSV
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => downloadText("result.json", toJson(table), "application/json")}>
          <Download /> Download as JSON
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void copy(toMarkdown(table))}>
          <ClipboardCopy /> Copy as a Markdown table
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void copy(toCsv(table))}>
          <ClipboardCopy /> Copy as CSV
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
