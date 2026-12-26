import type { DatabaseSchema, QueryResultSet, TableColumn, TableSchema } from "@codechatter/contracts";

import { quoteName } from "./table-sql.js";

/**
 * What a room's database is made of, asked of the database itself: every table with its
 * columns, keys, indexes and how many rows it has. The Databases tool's Structure and
 * Diagram, the query editor's completion and the AI's queries all read this one answer.
 *
 * Small tables are really counted; big ones give the database's own estimate, which
 * costs nothing. MongoDB has no columns to read, so its fields come from a sample of
 * documents, and Redis lists its keys by type.
 */
export const MAX_TABLES = 300;
/** Tables up to this size are counted. */
const COUNTED_BYTES = 16 * 1024 * 1024;
/** Documents looked at in each collection. */
const SAMPLE = 100;

/** One statement whose only value is the answer as JSON: the tables, one more than are shown. */
export const POSTGRES_SCHEMA = `
with t as (
  select c.oid, n.nspname, c.relname, c.relkind, c.reltuples
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where c.relkind in ('r', 'p', 'v', 'm', 'f') and n.nspname <> 'information_schema' and n.nspname !~ '^pg_'
  order by n.nspname <> 'public', n.nspname, c.relname
  limit ${MAX_TABLES + 1}
)
select coalesce(json_agg(json_build_object(
  'schema', t.nspname, 'name', t.relname, 'kind', t.relkind, 'estimate', t.reltuples,
  'count', case when t.relkind in ('r', 'm') and pg_table_size(t.oid) <= ${COUNTED_BYTES} and (t.relkind = 'r' or (select relispopulated from pg_class where oid = t.oid))
    then (xpath('/row/n/text()', query_to_xml(format('select count(*) as n from %I.%I', t.nspname, t.relname), false, true, '')))[1]::text end,
  'columns', (
    select json_agg(json_build_object(
      'name', a.attname, 'type', format_type(a.atttypid, a.atttypmod), 'nullable', not a.attnotnull,
      'default', pg_get_expr(d.adbin, d.adrelid), 'auto', a.attidentity <> '' or a.attgenerated <> '',
      'key', exists (select 1 from pg_index i where i.indrelid = t.oid and i.indisprimary and a.attnum = any(i.indkey)),
      'references', (
        select json_build_object('schema', fn.nspname, 'table', fc.relname, 'column', fa.attname)
        from pg_constraint k
        join pg_class fc on fc.oid = k.confrelid join pg_namespace fn on fn.oid = fc.relnamespace
        join pg_attribute fa on fa.attrelid = k.confrelid and fa.attnum = k.confkey[array_position(k.conkey, a.attnum)]
        where k.conrelid = t.oid and k.contype = 'f' and a.attnum = any(k.conkey) limit 1
      )) order by a.attnum)
    from pg_attribute a left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
    where a.attrelid = t.oid and a.attnum > 0 and not a.attisdropped),
  'indexes', (
    select json_agg(json_build_object('name', ic.relname, 'unique', i.indisunique, 'columns', (
      select string_agg(pg_get_indexdef(i.indexrelid, k, true), ', ' order by k) from generate_series(1, i.indnkeyatts) k)) order by not i.indisprimary, ic.relname)
    from pg_index i join pg_class ic on ic.oid = i.indexrelid where i.indrelid = t.oid)
) order by t.nspname <> 'public', t.nspname, t.relname), '[]')
from t`;

type PostgresTable = {
  schema: string;
  name: string;
  kind: "r" | "p" | "v" | "m" | "f";
  estimate: number;
  count: string | null;
  columns: { name: string; type: string; nullable: boolean; default: string | null; auto: boolean; key: boolean; references: { schema: string; table: string; column: string } | null }[] | null;
  indexes: { name: string; unique: boolean; columns: string }[] | null;
};

export function postgresSchema(json: string): DatabaseSchema {
  return listed(
    (JSON.parse(json) as PostgresTable[]).map((t) => {
      const estimated = t.count === null && t.estimate >= 0 && t.kind !== "v";
      return {
        name: t.name,
        ...(t.schema !== "public" && { schema: t.schema }),
        ...((t.kind === "v" || t.kind === "m") && { detail: "view" }),
        rows: t.count !== null ? Number(t.count) : estimated ? Math.round(t.estimate) : null,
        ...(estimated && { about: true as const }),
        columns: (t.columns ?? []).map((c) => ({
          name: c.name,
          type: c.type,
          nullable: c.nullable,
          ...(c.default !== null && { default: c.default }),
          ...(c.key && { key: true as const }),
          ...((c.auto || c.default?.startsWith("nextval(")) && { auto: true as const }),
          ...(c.references && {
            references: { table: c.references.table, column: c.references.column, ...(c.references.schema !== "public" && { schema: c.references.schema }) },
          }),
        })),
        indexes: t.indexes ?? [],
      };
    }),
  );
}

/** MySQL's and MariaDB's: tables, columns, indexes and foreign keys, a result set each. */
export function mysqlSchemaQuery(kind: "mysql" | "mariadb"): string {
  return [
    // MySQL keeps its statistics for a day unless told not to.
    kind === "mysql" ? "set session information_schema_stats_expiry = 0" : "",
    `select table_name as t, table_type as kind, table_rows as estimate, data_length as bytes from information_schema.tables where table_schema = database() order by table_name limit ${MAX_TABLES + 1}`,
    "select table_name as t, column_name as c, column_type as type, is_nullable as nullable, column_default as preset, column_key as k, extra from information_schema.columns where table_schema = database() order by table_name, ordinal_position",
    "select table_name as t, index_name as name, max(non_unique) as many, group_concat(coalesce(column_name, '(expression)') order by seq_in_index separator ', ') as columns_in from information_schema.statistics where table_schema = database() group by table_name, index_name order by table_name, index_name <> 'PRIMARY', index_name",
    "select table_name as t, column_name as c, referenced_table_name as to_table, referenced_column_name as to_column from information_schema.key_column_usage where table_schema = database() and referenced_table_name is not null",
  ]
    .filter(Boolean)
    .join(";\n");
}

/** The tables small enough to count, in one statement; null when there are none. */
export function mysqlCounts(sets: QueryResultSet[]): string | null {
  const small = rowsOf(sets)[0]?.filter((t) => t.kind === "BASE TABLE" && Number(t.bytes ?? 0) <= COUNTED_BYTES).slice(0, MAX_TABLES) ?? [];
  return small.length === 0 ? null : small.map((t, i) => `select ${i} as i, count(*) as n from ${quoteName("mysql", t.t!)}`).join(" union all ");
}

export function mysqlSchema(sets: QueryResultSet[], counts: QueryResultSet[]): DatabaseSchema {
  const [tables = [], columns = [], indexes = [], links = []] = rowsOf(sets);
  const small = tables.filter((t) => t.kind === "BASE TABLE" && Number(t.bytes ?? 0) <= COUNTED_BYTES).slice(0, MAX_TABLES);
  const counted = new Map((rowsOf(counts)[0] ?? []).map((row) => [small[Number(row.i)]?.t, Number(row.n)]));
  return listed(
    tables.map((t) => {
      const view = t.kind !== "BASE TABLE";
      const count = counted.get(t.t);
      const estimated = count === undefined && !view && t.estimate !== null && t.estimate !== undefined;
      return {
        name: t.t!,
        ...(view && { detail: "view" }),
        rows: count ?? (estimated ? Number(t.estimate) : null),
        ...(estimated && { about: true as const }),
        columns: columns
          .filter((c) => c.t === t.t)
          .map((c): TableColumn => {
            const link = links.find((l) => l.t === t.t && l.c === c.c);
            return {
              name: c.c!,
              type: c.type!,
              nullable: c.nullable === "YES",
              // MariaDB writes "no default" as the word NULL.
              ...(c.preset !== null && c.preset !== undefined && c.preset !== "NULL" && { default: c.preset }),
              ...(c.k === "PRI" && { key: true as const }),
              ...(/auto_increment|(?:virtual|stored|persistent) generated/i.test(c.extra ?? "") && { auto: true as const }),
              ...(link && { references: { table: link.to_table!, column: link.to_column! } }),
            };
          }),
        indexes: indexes.filter((x) => x.t === t.t).map((x) => ({ name: x.name!, columns: x.columns_in ?? "", unique: x.many === "0" })),
      };
    }),
  );
}

/** Each result set as records. Sets without rows have no columns in MySQL's XML, but they still count. */
function rowsOf(sets: QueryResultSet[]): Record<string, string | null>[][] {
  return sets
    .filter((set) => set.type === "rows")
    .map((set) => set.rows.map((row) => Object.fromEntries(set.columns.map((column, i) => [column.toLowerCase(), row[i] ?? null]))));
}

export const MONGO_SCHEMA = `
const kindOf = (v) => v === null || v === undefined ? "null" : Array.isArray(v) ? "array" : v instanceof Date ? "date" : v._bsontype ? v._bsontype : typeof v;
const out = [];
for (const info of db.getCollectionInfos().filter((c) => !c.name.startsWith("system.")).sort((a, b) => (a.name < b.name ? -1 : 1)).slice(0, ${MAX_TABLES + 1})) {
  const from = db.getCollection(info.name);
  const fields = {};
  const docs = from.find().limit(${SAMPLE}).toArray();
  for (const doc of docs) for (const name of Object.keys(doc)) {
    const field = (fields[name] = fields[name] || { in: 0, kinds: [] });
    const kind = kindOf(doc[name]);
    field.in++;
    if (!field.kinds.includes(kind)) field.kinds.push(kind);
  }
  const view = info.type === "view";
  out.push({ name: info.name, view, count: view ? null : from.estimatedDocumentCount(), sampled: docs.length, fields, indexes: view ? [] : from.getIndexes().map((x) => ({ name: x.name, key: x.key, unique: Boolean(x.unique) })) });
}
out`;

type MongoCollection = {
  name: string;
  view: boolean;
  count: number | null;
  sampled: number;
  fields: Record<string, { in: number; kinds: string[] }>;
  indexes: { name: string; key: Record<string, unknown>; unique: boolean }[];
};

export function mongoSchema(answer: unknown): DatabaseSchema {
  return listed(
    ((answer as MongoCollection[] | undefined) ?? []).map((c) => ({
      name: c.name,
      detail: c.view ? "view" : "collection",
      rows: c.count,
      columns: Object.entries(c.fields).map(([name, field]): TableColumn => {
        const kinds = field.kinds.filter((kind) => kind !== "null");
        return { name, type: kinds.join(" or ") || "null", nullable: field.in < c.sampled || field.kinds.includes("null"), ...(name === "_id" && { key: true as const }) };
      }),
      indexes: c.indexes.map((x) => ({
        name: x.name,
        columns: Object.entries(x.key).map(([column, way]) => (way === 1 ? column : way === -1 ? `${column} desc` : `${column} ${String(way)}`)).join(", "),
        unique: x.unique || x.name === "_id_",
      })),
    })),
  );
}

/** Redis's keys with their types and sizes, read in one go on the server (at most `MAX_KEYS`). */
export const MAX_KEYS = 500;
export const REDIS_KEYS = `
local out, cursor = {}, '0'
local size = { string = 'STRLEN', hash = 'HLEN', list = 'LLEN', set = 'SCARD', zset = 'ZCARD', stream = 'XLEN' }
repeat
  local page = redis.call('SCAN', cursor, 'COUNT', 1000)
  cursor = page[1]
  for _, key in ipairs(page[2]) do
    local kind = redis.call('TYPE', key).ok
    out[#out + 1] = { key, kind, size[kind] and redis.call(size[kind], key) or -1 }
    if #out > ${MAX_KEYS} then return out end
  end
until cursor == '0'
return out`;

export function redisSchema(answer: unknown): DatabaseSchema {
  const keys = (Array.isArray(answer) ? answer : []) as [string, string, number][];
  return {
    tables: keys
      .slice(0, MAX_KEYS)
      .map(([name, kind, size]): TableSchema => ({ name, detail: kind, rows: kind === "string" || size < 0 ? null : size, columns: [], indexes: [] }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    ...(keys.length > MAX_KEYS && { more: true as const }),
  };
}

function listed(tables: TableSchema[]): DatabaseSchema {
  return tables.length > MAX_TABLES ? { tables: tables.slice(0, MAX_TABLES), more: true } : { tables };
}
