import { z } from "zod";

/**
 * One-click databases (roadmap §14 D). Each runs in a container of its own on
 * the room's private network (ADR 0007), where code in the sandbox reaches it
 * by name: `postgres:5432`, `mysql:3306` and so on. Containers, images and
 * credentials: apps/runner/src/databases.ts.
 */
export const DATABASE_KINDS = ["postgres", "mysql", "mariadb", "mongo", "redis"] as const;
export type DatabaseKind = (typeof DATABASE_KINDS)[number];

export const DATABASES: Record<DatabaseKind, { name: string; port: number; env: string; terminal: string }> = {
  postgres: { name: "PostgreSQL 18", port: 5432, env: "POSTGRES_URL", terminal: "psql" },
  mysql: { name: "MySQL 8.4", port: 3306, env: "MYSQL_URL", terminal: "mysql -h mysql -u app app" },
  mariadb: { name: "MariaDB 11.8", port: 3306, env: "MARIADB_URL", terminal: "mariadb -h mariadb -u app app" },
  mongo: { name: "MongoDB 8.0", port: 27017, env: "MONGODB_URL", terminal: 'npx mongosh "$MONGODB_URL"' },
  redis: { name: "Redis (Valkey 9)", port: 6379, env: "REDIS_URL", terminal: 'redis-cli -u "$REDIS_URL"' },
};

/**
 * off: never started, no data. starting: downloading or starting up.
 * running: accepting connections. stopped: data kept, not running.
 * failed: it didn't start (detail says why).
 */
export type DatabaseState = "off" | "starting" | "running" | "stopped" | "failed";

export type DatabaseConnection = {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
  url: string;
  /** Environment variables that hold it in every terminal and Run. */
  env: string[];
};

export type DatabaseStatus = {
  kind: DatabaseKind;
  state: DatabaseState;
  /** While starting, what it's doing; when failed, why. */
  detail?: string;
  /** Only for people who can run code in the room. */
  connection?: DatabaseConnection;
};

/**
 * One result from the query console (runner: database-queries.ts). Rows for
 * SQL results, Redis replies and MongoDB documents; a message for a statement's
 * status ("INSERT 0 1"); a value for any other MongoDB answer, as JSON.
 */
export type QueryResultSet =
  | {
      type: "rows";
      columns: string[];
      rows: (string | null)[][];
      truncated?: boolean;
      /** MongoDB: each document's _id as Extended JSON, to find it again exactly. */
      ids?: string[];
    }
  | { type: "message"; text: string }
  | { type: "value"; text: string };

export type QueryResult = {
  results: QueryResultSet[];
  /** What went wrong, after any results that came before it. */
  error: string | null;
  ms: number;
  /** For a table preview: the query that made it, to edit in the console. */
  query?: string;
};

/** Rows on one page of the table browser. */
export const PREVIEW_ROWS = 100;

/**
 * Longest value a result carries: a few rows show theirs nearly whole, many rows show
 * the start of each. A longer one is cut and ends in "…", so it can't be edited there.
 */
export const CELL_CHARS = { few: 50_000, many: 2_000, fewRows: 20 } as const;
export const isCutCell = (text: string) =>
  text.endsWith("…") && (text.length === CELL_CHARS.few + 1 || text.length === CELL_CHARS.many + 1);

/** A table, view, collection or key, for the table browser. */
export type DatabaseTable = { name: string; schema?: string; detail?: string };

export type TableColumn = {
  name: string;
  /** As the database writes it. For MongoDB, the types seen in a sample of its documents. */
  type: string;
  nullable: boolean;
  default?: string;
  /** Part of the primary key. */
  key?: true;
  /** The database fills it in: an identity, a serial, auto-increment or a generated column. */
  auto?: true;
  /** A foreign key to another table's column. */
  references?: { table: string; schema?: string; column: string };
};
export type TableIndex = { name: string; columns: string; unique: boolean };

/**
 * What a table is made of: for its Structure, the editor's completion, the diagram and
 * the AI. `rows` is counted for small tables and the database's own estimate (`about`)
 * for big ones; null when nobody knows.
 */
export type TableSchema = DatabaseTable & { rows: number | null; about?: true; columns: TableColumn[]; indexes: TableIndex[] };
export type DatabaseSchema = { tables: TableSchema[]; /** There are more tables than are listed. */ more?: true };

const Name = z.string().min(1).max(512);
/** A value as text (the database makes it the column's type), or NULL. NUL can't be in any of them. */
const Value = z.string().max(100_000).refine((text) => !text.includes("\0"), "A value can't contain a NUL character.").nullable();

/** How the table browser filters a column. Text comparisons ignore case. */
export const FILTER_OPS = ["is", "is not", "contains", "starts with", "more than", "less than", "is empty", "is not empty"] as const;
export type FilterOp = (typeof FILTER_OPS)[number];
export const TableFilter = z.object({ column: Name, op: z.enum(FILTER_OPS), value: z.string().max(2000).default("") });
export type TableFilter = z.infer<typeof TableFilter>;

/** Which of a table's rows: every filter must match. Without a sort, the database's own order. */
const VIEW = {
  offset: z.number().int().min(0).max(10_000_000).optional(),
  sort: z.array(z.object({ column: Name, desc: z.boolean().default(false) })).max(8).optional(),
  filters: z.array(TableFilter).max(8).optional(),
};
export type TableView = { offset?: number | undefined; sort?: { column: string; desc: boolean }[] | undefined; filters?: TableFilter[] | undefined };

const Values = z.record(Name, Value).refine((row) => Object.keys(row).length > 0 && Object.keys(row).length <= 500, "Nothing to change.");
/**
 * One change to a table's rows, each found by its whole primary key. For MongoDB the key
 * is `{ _id }` and a document is `{ document }`, both Extended JSON; for Redis, `{ key }`.
 */
export const RowChange = z.discriminatedUnion("type", [
  z.object({ type: z.literal("insert"), values: z.record(Name, Value) }),
  z.object({ type: z.literal("update"), key: Values, values: Values }),
  z.object({ type: z.literal("delete"), keys: z.array(Values).min(1).max(PREVIEW_ROWS) }),
]);
export type RowChange = z.infer<typeof RowChange>;
/** What a change did, and the statement that did it. */
export type RowChangeResult = { changed: number; query: string };

/** SQL for the SQL databases, one mongosh expression for MongoDB, one command per line for Redis. */
export const QueryInput = z.object({ query: z.string().trim().min(1, "Write a query first.").max(100_000) });
export const TablePreviewInput = z.object({ name: Name, schema: z.string().max(512).optional(), ...VIEW });
export const RowChangeInput = z.object({ name: Name, schema: z.string().max(512).optional(), change: RowChange });

/**
 * Finding PostgreSQL rows by meaning (runner: meaning.ts): a text column is read by the server's embedding model into numbers, kept in a
 * column beside it, and the rows nearest to what's asked come first. `near.column` is the one with the numbers.
 */
export const NearestInput = z.object({
  name: Name,
  schema: z.string().max(512).optional(),
  near: z.object({ column: Name, text: z.string().trim().min(1, "Write what to look for.").max(2_000).refine((text) => !text.includes("\0"), "That has a NUL character in it.") }),
  offset: VIEW.offset,
  filters: VIEW.filters,
});
export type NearestInput = z.infer<typeof NearestInput>;
/** `waiting`: rows whose text hasn't been read yet, or has changed since, so they can't be found. */
export type NearestResult = QueryResult & { waiting: number };
/** `column` is the text to read. `again`: from the start, with the model there is now. */
export const MeaningInput = z.object({ name: Name, schema: z.string().max(512).optional(), column: Name, again: z.boolean().optional() });
export type MeaningInput = z.infer<typeof MeaningInput>;
/**
 * What one round did, and how many rows are left for the next. `wait`: the room has used its AI requests for now, so ask again after that many
 * seconds; `left` is null when that came before the rows were counted.
 */
export type MeaningProgress = { column: string; done: number; left: number | null; wait?: number };
/** The column with the numbers for a text column. */
export const meaningColumn = (column: string) => `${column.slice(0, 50)}_embedding`;
/** The runner is told the model too: only the API knows which one the server has. */
export const NearestRunnerInput = NearestInput.extend({ model: z.string().min(1).max(200) });
export const MeaningRunnerInput = MeaningInput.extend({ model: z.string().min(1).max(200) });

/**
 * A SQLite database in the room (runner: sqlite.ts): a file in the sandbox, found by
 * its header, as an app makes it (Django's db.sqlite3, a Flask app's). It needs no
 * server, so the Databases tool opens it as it is.
 */
export type SqliteFile = { path: string; bytes: number };
const SqlitePath = z
  .string()
  .min(1)
  .max(1024)
  .refine((path) => !path.startsWith("/") && !path.split("/").includes(".."), "That isn't a file in the room.");
export const SqliteTarget = z.object({ path: SqlitePath });
export const SqliteQueryInput = QueryInput.extend({ path: SqlitePath });
export const SqlitePreviewInput = z.object({ path: SqlitePath, name: Name, ...VIEW });
export const SqliteChangeInput = z.object({ path: SqlitePath, name: Name, change: RowChange });

/**
 * DuckDB in the Databases tool (runner: duckdb.ts): the room's DuckDB files, and SQL
 * over its CSV, Parquet and JSON files ("data"), which a request without a path
 * opens: an empty DuckDB in the room's folder, where `select * from 'sales.csv'` works.
 */
export type DuckdbListing = { files: SqliteFile[]; data: SqliteFile[] };
export const DuckdbTarget = z.object({ path: SqlitePath.optional() });
export const DuckdbQueryInput = QueryInput.extend({ path: SqlitePath.optional() });
/** A table of a DuckDB file, or (without a path) one of the room's data files by its path. */
export const DuckdbPreviewInput = z.object({ path: SqlitePath.optional(), name: z.string().min(1).max(1024), schema: z.string().max(512).optional(), ...VIEW });
/** Only a DuckDB file's tables: data files are read, not written. */
export const DuckdbChangeInput = SqliteChangeInput.extend({ schema: z.string().max(512).optional() });
