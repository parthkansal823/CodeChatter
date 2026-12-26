/** What the query editor suggests as you type, from the database's own tables and columns. */
import type { DatabaseSchema, TableSchema } from "@codechatter/contracts";

import type { Engine } from "./engines";

export type Suggestion = { label: string; kind: "table" | "column" | "keyword" | "function"; insert?: string; detail?: string };

const KEYWORDS =
  "select from where and or not in is null like between exists distinct as join left right inner full outer cross on using group by having order asc desc limit offset union all except intersect with recursive insert into values update set delete create table view index unique primary key foreign references default check constraint alter add column drop rename to if case when then else end returning begin commit rollback explain true false".split(" ");
const FUNCTIONS = "count sum avg min max coalesce nullif cast lower upper length trim substring replace concat round abs now current_date current_timestamp row_number rank lag lead".split(" ");
const DIALECT: Partial<Record<Engine, string[]>> = {
  postgres: ["ilike", "jsonb", "serial", "text", "timestamptz", "generate_series", "string_agg", "date_trunc", "to_char", "on conflict do nothing"],
  mysql: ["auto_increment", "varchar", "date_format", "group_concat", "on duplicate key update", "show tables", "describe"],
  mariadb: ["auto_increment", "varchar", "date_format", "group_concat", "on duplicate key update", "show tables", "describe"],
  sqlite: ["autoincrement", "text", "strftime", "group_concat", "pragma", "glob"],
  duckdb: ["ilike", "read_csv", "read_parquet", "read_json", "summarize", "describe", "date_trunc", "string_agg", "pivot", "qualify", "sample"],
};

const REDIS =
  "GET SET SETEX DEL EXISTS EXPIRE TTL PERSIST TYPE KEYS SCAN RENAME INCR INCRBY DECR APPEND STRLEN MGET MSET HGET HSET HGETALL HDEL HKEYS HLEN HINCRBY LPUSH RPUSH LPOP RPOP LRANGE LLEN SADD SREM SMEMBERS SISMEMBER SCARD ZADD ZREM ZRANGE ZSCORE ZCARD ZINCRBY XADD XRANGE XLEN PUBLISH DBSIZE INFO FLUSHDB PING".split(" ");
const MONGO_METHODS =
  "find findOne aggregate countDocuments distinct insertOne insertMany updateOne updateMany replaceOne deleteOne deleteMany createIndex getIndexes dropIndex estimatedDocumentCount drop".split(" ");
const MONGO_STAGES = "$match $group $sort $limit $skip $project $unwind $lookup $count $addFields $gt $gte $lt $lte $ne $in $nin $exists $regex $and $or $not $sum $avg $min $max $push $set $unset $inc".split(" ");

/** A name as it has to be written in a query: quoted when it isn't a plain lower-case word. */
export function writtenName(engine: Engine, name: string): string {
  const mysql = engine === "mysql" || engine === "mariadb";
  const plain = engine === "postgres" ? /^[a-z_][a-z0-9_]*$/ : /^[A-Za-z_][A-Za-z0-9_]*$/;
  if (plain.test(name) && !KEYWORDS.includes(name.toLowerCase())) return name;
  return mysql ? `\`${name.replace(/`/g, "``")}\`` : `"${name.replace(/"/g, '""')}"`;
}

export function writtenTable(engine: Engine, table: { name: string; schema?: string }, dataFiles = false): string {
  if (dataFiles) return `'${table.name.replace(/'/g, "''")}'`;
  return `${table.schema ? `${writtenName(engine, table.schema)}.` : ""}${writtenName(engine, table.name)}`;
}

const NAME = String.raw`(?:"[^"]+"|'[^']+'|\x60[^\x60]+\x60|[\w$]+)`;
const plainName = (written: string) => written.replace(/^["'`]|["'`]$/g, "");

/** The tables a statement reads or writes, by what it calls them: `from orders o` makes both "orders" and "o" orders. */
export function tablesIn(statement: string, schema: DatabaseSchema): Map<string, TableSchema> {
  const named = new Map<string, TableSchema>();
  const mention = new RegExp(String.raw`\b(?:from|join|update|into|table)\s+(?:(${NAME})\.)?(${NAME})(?:\s+(?:as\s+)?(${NAME}))?`, "gi");
  for (const match of statement.matchAll(mention)) {
    const name = plainName(match[2]!);
    const table = schema.tables.find((t) => t.name === name && (!match[1] || t.schema === plainName(match[1]))) ?? schema.tables.find((t) => t.name.toLowerCase() === name.toLowerCase());
    if (!table) continue;
    named.set(name.toLowerCase(), table);
    const alias = match[3] && plainName(match[3]);
    if (alias && !KEYWORDS.includes(alias.toLowerCase())) named.set(alias.toLowerCase(), table);
  }
  return named;
}

const columnsOf = (engine: Engine, table: TableSchema): Suggestion[] =>
  table.columns.map((column) => ({
    label: column.name,
    kind: "column",
    insert: engine === "mongo" ? (/^[\w$]+$/.test(column.name) ? column.name : JSON.stringify(column.name)) : writtenName(engine, column.name),
    detail: `${column.type} · ${table.name}`,
  }));

/** `before` is the statement up to the cursor, `statement` all of it. */
export function suggest(engine: Engine, schema: DatabaseSchema, before: string, statement: string, dataFiles = false): Suggestion[] {
  if (engine === "redis") {
    const line = before.slice(before.lastIndexOf("\n") + 1);
    if (!/\s/.test(line.trimStart())) return REDIS.map((label) => ({ label, kind: "keyword" }));
    return schema.tables.map((key) => ({ label: key.name, kind: "table", insert: /\s/.test(key.name) ? JSON.stringify(key.name) : key.name, ...(key.detail && { detail: key.detail }) }));
  }
  if (engine === "mongo") return suggestMongo(schema, before);

  const tables = tablesIn(statement, schema);
  const after = new RegExp(String.raw`(${NAME})\.\s*[\w$]*$`).exec(before);
  if (after) {
    const owner = plainName(after[1]!);
    const table = tables.get(owner.toLowerCase()) ?? schema.tables.find((t) => t.name === owner);
    if (table) return columnsOf(engine, table);
    return schema.tables.filter((t) => t.schema === owner).map((t) => ({ label: t.name, kind: "table", insert: writtenName(engine, t.name) }));
  }
  const listed: Suggestion[] = schema.tables.map((table) => ({
    label: table.schema ? `${table.schema}.${table.name}` : table.name,
    kind: "table",
    insert: writtenTable(engine, table, dataFiles),
    detail: table.detail ?? "table",
  }));
  // Right after FROM or JOIN only a table makes sense.
  if (/\b(?:from|join|into|update|table)\s+["`']?[\w$]*$/i.test(before)) return listed;
  const columns = new Map<string, Suggestion>();
  for (const table of new Set(tables.values())) for (const column of columnsOf(engine, table)) if (!columns.has(column.label)) columns.set(column.label, column);
  return [
    ...columns.values(),
    ...listed,
    ...KEYWORDS.map((label): Suggestion => ({ label, kind: "keyword" })),
    ...(DIALECT[engine] ?? []).map((label): Suggestion => ({ label, kind: "keyword" })),
    ...FUNCTIONS.map((label): Suggestion => ({ label, kind: "function", insert: label.startsWith("current_") ? label : `${label}(` })),
  ];
}

function suggestMongo(schema: DatabaseSchema, before: string): Suggestion[] {
  const plain = (name: string) => /^[A-Za-z_$][\w$]*$/.test(name);
  if (/\bdb\.[\w$]*$/.test(before))
    return [
      ...schema.tables.filter((c) => plain(c.name)).map((c): Suggestion => ({ label: c.name, kind: "table", detail: c.detail ?? "collection" })),
      ...["getCollection(", "getCollectionNames()", "createCollection(", "stats()"].map((label): Suggestion => ({ label, kind: "function" })),
    ];
  if (/\bdb\.[\w$]+\.[\w$]*$|getCollection\([^)]*\)\.[\w$]*$/.test(before)) return MONGO_METHODS.map((label) => ({ label, kind: "function", insert: `${label}(` }));
  if (/\)\s*\.[\w$]*$/.test(before)) return ["sort(", "limit(", "skip(", "toArray()", "count()", "explain()"].map((label) => ({ label, kind: "function" }));
  // Inside the braces: the fields of the collection last named, and MongoDB's own words.
  const named = [...before.matchAll(/\bdb\.([\w$]+)|getCollection\(\s*["']([^"']+)["']/g)].at(-1);
  const collection = schema.tables.find((c) => c.name === (named?.[1] ?? named?.[2]));
  return [
    ...(collection ? columnsOf("mongo", collection) : []),
    ...MONGO_STAGES.map((label): Suggestion => ({ label, kind: "keyword" })),
    { label: "db", kind: "keyword" },
  ];
}
