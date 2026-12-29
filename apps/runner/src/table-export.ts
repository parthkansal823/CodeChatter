import type { DatabaseKind, DatabaseTable, TableView } from "@codechatter/contracts";
import { Transform } from "node:stream";

import { mysqlRow, queryCommand } from "./database-queries.js";
import { mongoRows, selectRows, tableName } from "./table-sql.js";

/**
 * A table to download, every row of it (or those its filters leave, in the order it's
 * sorted): CSV from the SQL databases, one JSON document per line from MongoDB. It's
 * streamed from the database's own client, so a big table costs no memory here.
 */
export type Export = { cmd: string[]; env: string[]; extension: "csv" | "jsonl"; contentType: string; through?: Transform };

export function exportCommand(kind: Exclude<DatabaseKind, "redis">, table: Pick<DatabaseTable, "name" | "schema"> & TableView, password: string): Export {
  const view = { sort: table.sort, filters: table.filters };
  const csv = { extension: "csv" as const, contentType: "text/csv; charset=utf-8" };
  if (kind === "mongo") {
    const script = `const __all = ${mongoRows(table.name, view)};\nwhile (__all.hasNext()) print(EJSON.stringify(__all.next()));`;
    const { cmd, env } = queryCommand("mongo", "0", password);
    // The same client and connection as a query, with this script and plain printing.
    return { cmd: ["sh", "-c", 'exec mongosh --quiet --norc "$CC_MONGO_URL" --eval "$1"', ...cmd.slice(3, 4), script], env, extension: "jsonl", contentType: "application/x-ndjson" };
  }
  const query = selectRows(kind, tableName(kind, table), view);
  if (kind === "postgres") {
    return { cmd: ["psql", "-X", "-v", "ON_ERROR_STOP=1", "-U", "app", "-d", "app", "-c", `copy (${query}) to stdout (format csv, header)`], env: [`PGPASSWORD=${password}`], ...csv };
  }
  return { cmd: [kind, "--xml", "--quick", "--binary-as-hex", "-u", "app", "app", "-e", query], env: [`MYSQL_PWD=${password}`], through: xmlToCsv(), ...csv };
}

/** A line of CSV, as Postgres writes it: NULL is nothing at all, an empty text is "". */
export function csvLine(values: (string | null)[]): string {
  return `${values.map((value) => (value === null ? "" : value === "" || /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value)).join(",")}\n`;
}

/** The MySQL clients have no CSV, and their plain output can't tell NULL from the word: rows are read from their XML as they come. */
export function xmlToCsv(): Transform {
  let pending = "";
  let headed = false;
  // Decoded by the stream, so a character split between two chunks stays whole.
  const decoder = new TextDecoder();
  const take = (from = 0) => {
    let out = "";
    for (let end = pending.indexOf("</row>", from); end >= 0; end = pending.indexOf("</row>")) {
      const { columns, values } = mysqlRow(pending.slice(0, end));
      if (!headed) out += csvLine(columns);
      headed = true;
      out += csvLine(values);
      pending = pending.slice(end + "</row>".length);
    }
    return out;
  };
  return new Transform({
    transform(chunk: Buffer, _encoding, done) {
      // A row's end is looked for in what's new (and could have been cut in two): a row can be megabytes, in pieces of a few kilobytes.
      const seen = Math.max(0, pending.length - "</row>".length);
      pending += decoder.decode(chunk, { stream: true });
      done(null, take(seen));
    },
    flush(done) {
      pending += decoder.decode();
      done(null, take());
    },
  });
}
