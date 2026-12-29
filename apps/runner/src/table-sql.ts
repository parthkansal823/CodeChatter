import type { DatabaseTable, FilterOp, RowChange, TableFilter, TableView } from "@codechatter/contracts";

/**
 * What the table browser asks for, as statements a person could have typed (they're
 * shown, and open in the console): one page of a table's rows, sorted and filtered, and
 * one change to its rows. Names and values are quoted for each database here and nowhere
 * else. The values are text; the database turns them into the column's type.
 */
export type Dialect = "postgres" | "mysql" | "mariadb" | "sqlite" | "duckdb";
type Table = Pick<DatabaseTable, "name" | "schema">;

const mysqlish = (dialect: Dialect) => dialect === "mysql" || dialect === "mariadb";

export function quoteName(dialect: Dialect, name: string): string {
  return mysqlish(dialect) ? `\`${name.replace(/`/g, "``")}\`` : `"${name.replace(/"/g, '""')}"`;
}

export function quoteValue(dialect: Dialect, value: string | null): string {
  if (value === null) return "null";
  const doubled = value.replace(/'/g, "''");
  if (!value.includes("\\") || dialect === "sqlite" || dialect === "duckdb") return `'${doubled}'`;
  // Postgres reads a backslash as itself or not depending on a setting, except in E''; MySQL always escapes with it.
  return `${dialect === "postgres" ? "E" : ""}'${doubled.replace(/\\/g, "\\\\")}'`;
}

export function tableName(dialect: Dialect, table: Table): string {
  return `${table.schema ? `${quoteName(dialect, table.schema)}.` : ""}${quoteName(dialect, table.name)}`;
}

function condition(dialect: Dialect, { column, op, value }: TableFilter): string {
  const name = quoteName(dialect, column);
  const text = dialect === "postgres" ? `${name}::text` : `cast(${name} as ${mysqlish(dialect) ? "char" : dialect === "sqlite" ? "text" : "varchar"})`;
  const like = (pattern: string) => {
    const quoted = quoteValue(dialect, pattern);
    if (mysqlish(dialect)) return `${text} like ${quoted}`;
    // A backslash is Postgres's own escape in a pattern; the others have none until told.
    if (dialect === "postgres") return `${text} ilike ${quoted}`;
    return `${text} ${dialect === "sqlite" ? "like" : "ilike"} ${quoted} escape '\\'`;
  };
  const plain = value.replace(/[\\%_]/g, "\\$&");
  const conditions: Record<FilterOp, () => string> = {
    is: () => `${name} = ${quoteValue(dialect, value)}`,
    "is not": () => `(${name} <> ${quoteValue(dialect, value)} or ${name} is null)`,
    contains: () => like(`%${plain}%`),
    "starts with": () => like(`${plain}%`),
    "more than": () => `${name} > ${quoteValue(dialect, value)}`,
    "less than": () => `${name} < ${quoteValue(dialect, value)}`,
    "is empty": () => `(${name} is null or ${text} = '')`,
    "is not empty": () => `(${name} is not null and ${text} <> '')`,
  };
  return conditions[op]();
}

/** A page of `source`'s rows (all of them without a limit): a table's quoted name, or for DuckDB a file's path as a string. */
export function selectRows(dialect: Dialect, source: string, view: TableView, limit?: number): string {
  const where = (view.filters ?? []).map((filter) => condition(dialect, filter));
  const order = (view.sort ?? []).map(({ column, desc }) => `${quoteName(dialect, column)}${desc ? " desc" : ""}`);
  return [
    `select * from ${source}`,
    where.length > 0 ? `where ${where.join(" and ")}` : "",
    order.length > 0 ? `order by ${order.join(", ")}` : "",
    limit === undefined ? "" : `limit ${limit}`,
    view.offset ? `offset ${view.offset}` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

export function changeRows(dialect: Dialect, table: Table, change: RowChange): string {
  const into = tableName(dialect, table);
  const equals = (row: Record<string, string | null>) =>
    Object.entries(row)
      .map(([column, value]) => (value === null ? `${quoteName(dialect, column)} is null` : `${quoteName(dialect, column)} = ${quoteValue(dialect, value)}`))
      .join(" and ");
  switch (change.type) {
    case "insert": {
      const columns = Object.keys(change.values);
      if (columns.length === 0) return `insert into ${into} ${mysqlish(dialect) ? "() values ()" : "default values"}`;
      return `insert into ${into} (${columns.map((column) => quoteName(dialect, column)).join(", ")}) values (${columns.map((column) => quoteValue(dialect, change.values[column]!)).join(", ")})`;
    }
    case "update":
      return `update ${into} set ${Object.entries(change.values)
        .map(([column, value]) => `${quoteName(dialect, column)} = ${quoteValue(dialect, value)}`)
        .join(", ")} where ${equals(change.key)}`;
    case "delete":
      return `delete from ${into} where ${change.keys.length === 1 ? equals(change.keys[0]!) : change.keys.map((key) => `(${equals(key)})`).join(" or ")}`;
  }
}

/** How many rows a change changed, from what the client or the file's driver said about it. */
export function changedFrom(said: string): number {
  // A line of the client's own, which is short. What a trigger or a procedure says isn't.
  if (said.length > 1000) return 0;
  // MySQL counts a row set to what it already was as matched, not as affected.
  const matched = /Rows matched: (\d+)/.exec(said);
  const count = matched ?? /(?:INSERT \d+|UPDATE|DELETE) (\d+)/.exec(said) ?? /(\d+) rows? (?:affected|changed)/.exec(said);
  return count ? Number(count[1]) : 0;
}

const js = (value: unknown) => JSON.stringify(value);

/** What someone typed, as the kinds of value MongoDB may be holding: "5" finds 5 and "5". The most likely comes first. */
function mongoValues(text: string): string[] {
  const kinds: string[] = [];
  if (/^-?\d+(\.\d+)?$/.test(text) && Number.isFinite(Number(text))) kinds.push(String(Number(text)));
  if (text === "true" || text === "false" || text === "null") kinds.push(text);
  if (/^[0-9a-f]{24}$/i.test(text)) kinds.push(`ObjectId(${js(text)})`);
  if (/^\d{4}-\d\d-\d\d(T[\d:.]+(Z|[+-]\d\d:\d\d)?)?$/.test(text) && !Number.isNaN(Date.parse(text))) kinds.push(`ISODate(${js(text)})`);
  return [...kinds, js(text)];
}

function mongoCondition({ column, op, value }: TableFilter): string {
  const values = mongoValues(value);
  const regex = (pattern: string) => `{ $regex: ${js(pattern)}, $options: "i" }`;
  const plain = value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const conditions: Record<FilterOp, () => string> = {
    is: () => (values.length === 1 ? values[0]! : `{ $in: [${values.join(", ")}] }`),
    "is not": () => `{ $nin: [${values.join(", ")}] }`,
    contains: () => regex(plain),
    "starts with": () => regex(`^${plain}`),
    "more than": () => `{ $gt: ${values[0]} }`,
    "less than": () => `{ $lt: ${values[0]} }`,
    "is empty": () => `{ $in: [null, ""] }`,
    "is not empty": () => `{ $nin: [null, ""] }`,
  };
  return `{ ${js(column)}: ${conditions[op]()} }`;
}

export function mongoRows(collection: string, view: TableView, limit?: number): string {
  const filters = (view.filters ?? []).map(mongoCondition);
  const sort = (view.sort ?? []).map(({ column, desc }) => `${js(column)}: ${desc ? -1 : 1}`);
  return [
    `db.getCollection(${js(collection)}).find(${filters.length > 1 ? `{ $and: [${filters.join(", ")}] }` : (filters[0] ?? "")})`,
    sort.length > 0 ? `.sort({ ${sort.join(", ")} })` : "",
    view.offset ? `.skip(${view.offset})` : "",
    limit === undefined ? "" : `.limit(${limit})`,
  ].join("");
}

/** Why a document can't be saved, before MongoDB is asked. */
export class RowChangeError extends Error {}

function extendedJson(text: string | null | undefined, what: string): string {
  try {
    const value: unknown = JSON.parse(text ?? "");
    if (what === "document" && (typeof value !== "object" || value === null || Array.isArray(value))) throw new Error();
    return `EJSON.parse(${js(JSON.stringify(value))})`;
  } catch {
    throw new RowChangeError(what === "document" ? "A document has to be a JSON object, like { \"name\": \"Ada\" }." : "That document's _id couldn't be read.");
  }
}

export function mongoChange(collection: string, change: RowChange): string {
  const into = `db.getCollection(${js(collection)})`;
  switch (change.type) {
    case "insert":
      return `${into}.insertOne(${extendedJson(change.values.document, "document")})`;
    case "update":
      return `${into}.replaceOne({ _id: ${extendedJson(change.key._id, "id")} }, ${extendedJson(change.values.document, "document")})`;
    case "delete":
      return `${into}.deleteMany({ _id: { $in: [${change.keys.map((key) => extendedJson(key._id, "id")).join(", ")}] } })`;
  }
}

/** How many documents a change touched, from MongoDB's answer to it. */
export function mongoChanged(answer: unknown): number {
  if (typeof answer !== "object" || answer === null) return 0;
  const said = answer as { insertedId?: unknown; matchedCount?: number; deletedCount?: number };
  return said.deletedCount ?? said.matchedCount ?? (said.insertedId === undefined ? 0 : 1);
}

/** Redis: a key deleted, or a string's value set (an expiry it has stays). Never through a shell. */
export function redisChange(change: RowChange): string[] {
  const text = (value: string | null | undefined) => {
    if (typeof value !== "string") throw new RowChangeError("A key and its value have to be text.");
    return value;
  };
  switch (change.type) {
    case "insert":
      return ["SET", text(change.values.key), text(change.values.value), "NX"];
    case "update":
      return ["SET", text(change.key.key), text(change.values.value), "XX", "KEEPTTL"];
    case "delete":
      return ["DEL", ...change.keys.map((key) => text(key.key))];
  }
}
