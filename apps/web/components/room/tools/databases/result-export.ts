/** A result as text to take somewhere else: CSV, JSON, or a table for a README or a chat message. */

export type ResultTable = { columns: string[]; rows: (string | null)[][] };

const csvCell = (value: string | null) => (value === null ? "" : value === "" || /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);

/** NULL is nothing at all and an empty text is "", as Postgres writes them. */
export function toCsv({ columns, rows }: ResultTable): string {
  return `${[columns, ...rows].map((row) => row.map(csvCell).join(",")).join("\n")}\n`;
}

/** Column names made different, so that `select 1 as a, 2 as a` keeps both. */
function distinct(columns: string[]): string[] {
  const seen = new Map<string, number>();
  return columns.map((name) => {
    const times = (seen.get(name) ?? 0) + 1;
    seen.set(name, times);
    return times === 1 ? name : `${name}_${times}`;
  });
}

/** Values stay as text, as the database printed them: a long number isn't rounded on the way. */
export function toJson({ columns, rows }: ResultTable): string {
  const names = distinct(columns);
  return `${JSON.stringify(rows.map((row) => Object.fromEntries(names.map((name, i) => [name, row[i] ?? null]))), null, 2)}\n`;
}

export function toMarkdown({ columns, rows }: ResultTable): string {
  const cell = (value: string | null) => (value ?? "").replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/\r?\n/g, "<br>");
  const line = (row: (string | null)[]) => `| ${row.map(cell).join(" | ")} |`;
  return `${[line(columns), `|${columns.map(() => " --- |").join("")}`, ...rows.map(line)].join("\n")}\n`;
}

/** Columns whose every value is a number, to line up on the right. */
export function numberColumns({ columns, rows }: ResultTable): boolean[] {
  return columns.map((_, i) => {
    const values = rows.map((row) => row[i]).filter((value): value is string => value !== null && value !== undefined);
    return values.length > 0 && values.every((value) => /^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(value));
  });
}
