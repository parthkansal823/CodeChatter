/** The tables and how they refer to each other, as a Mermaid entity relationship diagram: drawn in the tool, and saved in the room as text. */
import type { DatabaseSchema, TableSchema } from "@codechatter/contracts";

import { shortType } from "./engines";

/** More tables than this don't fit a picture anyone can read: the ones with relationships come first. */
export const DIAGRAM_TABLES = 40;
const COLUMNS = 25;

const label = (table: Pick<TableSchema, "name" | "schema">) => (table.schema ? `${table.schema}.${table.name}` : table.name);
/** Mermaid takes only plain words as types and column names. */
const word = (text: string) => text.replace(/\(.*?\)/g, "").trim().replace(/[^\p{L}\p{N}_-]+/gu, "_").replace(/^(?=[^\p{L}_])/u, "_") || "_";

export function erDiagram(schema: DatabaseSchema): { text: string; shown: number; links: number } {
  const linked = new Set<string>();
  for (const table of schema.tables)
    for (const column of table.columns)
      if (column.references) {
        linked.add(label(table));
        linked.add(label({ name: column.references.table, ...(column.references.schema && { schema: column.references.schema }) }));
      }
  const tables = schema.tables
    .filter((table) => table.detail !== "view")
    .sort((a, b) => Number(linked.has(label(b))) - Number(linked.has(label(a))))
    .slice(0, DIAGRAM_TABLES);
  const ids = new Map(tables.map((table, i) => [label(table), `t${i + 1}`]));
  const lines = ["erDiagram"];
  for (const table of tables) {
    lines.push(`  ${ids.get(label(table))}["${label(table).replace(/["\\]/g, "'")}"] {`);
    for (const column of table.columns.slice(0, COLUMNS)) {
      const marks = [column.key && "PK", column.references && "FK"].filter(Boolean).join(", ");
      lines.push(`    ${word(shortType(column.type))} ${word(column.name)}${marks ? ` ${marks}` : ""}`);
    }
    if (table.columns.length > COLUMNS) lines.push(`    and_more ${table.columns.length - COLUMNS}_columns`.replace(/ (\d)/, " _$1"));
    lines.push("  }");
  }
  let links = 0;
  for (const table of tables)
    for (const column of table.columns) {
      const to = column.references && ids.get(label({ name: column.references.table, ...(column.references.schema && { schema: column.references.schema }) }));
      if (!to) continue;
      links++;
      // One of the other table's rows, for none or many of these; it may be missing when the column can be empty.
      lines.push(`  ${to} ${column.nullable ? "|o" : "||"}--o{ ${ids.get(label(table))} : "${column.name.replace(/["\\]/g, "'")}"`);
    }
  return { text: `${lines.join("\n")}\n`, shown: tables.length, links };
}
