/**
 * The room's data tables (n8n's Data Tables): small tables of rows that flows keep between runs, in the sandbox's own SQLite file
 * (~/automations/tables.db), not in the room's files. Each table has typed columns (text, a number, true or false, a date), and every row has an id and
 * when it was added and changed. The built-in step Data table (builtins.mjs) and the tool's Data tables view (automation.py runs this file with a request
 * on its input) both come through here, so the rules are in one place.
 */
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";

export const MOST_TABLES = 50;
export const MOST_COLUMNS = 50;
export const MOST_ROWS = 10_000;
export const MOST_CELL_CHARACTERS = 10_000;
export const MOST_READ = 1000;
export const COLUMN_TYPES = ["text", "number", "boolean", "date"];
const TABLE_NAME = /^[\p{L}\p{N}][\p{L}\p{N} _.-]{0,59}$/u;
const COLUMN_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,39}$/;
const RESERVED = new Set(["id", "createdAt", "updatedAt"]);

export const tablesPath = (env = process.env) => join(env.HOME ?? "/tmp", "automations", "tables.db");

/** A value as its column keeps it: text, a finite number, true or false, a date (as ISO text), or nothing; what's wrong, otherwise. */
export function cellOf(column, value) {
  if (value === undefined || value === null || value === "") return null;
  if (column.type === "number") {
    const number = typeof value === "number" ? value : Number(String(value).trim());
    if (!Number.isFinite(number)) throw new Error(`${column.name} takes a number: ${String(value).slice(0, 40)} isn't one.`);
    return number;
  }
  if (column.type === "boolean") {
    const text = String(value).trim().toLowerCase();
    if (value === true || ["true", "yes", "1"].includes(text)) return true;
    if (value === false || ["false", "no", "0"].includes(text)) return false;
    throw new Error(`${column.name} takes true or false: ${String(value).slice(0, 40)} isn't either.`);
  }
  if (column.type === "date") {
    const at = typeof value === "number" ? new Date(value) : new Date(String(value).trim());
    if (Number.isNaN(at.getTime())) throw new Error(`${column.name} takes a date: ${String(value).slice(0, 40)} isn't one.`);
    return at.toISOString();
  }
  const text = typeof value === "object" ? JSON.stringify(value) : String(value);
  if (text.length > MOST_CELL_CHARACTERS) throw new Error(`${column.name} keeps up to ${MOST_CELL_CHARACTERS.toLocaleString("en")} characters.`);
  return text;
}

/** A row's cells from an item: its fields named as the table's columns, each as its column keeps it; other fields are left out. */
export function cellsOf(columns, item, { partial = false } = {}) {
  if (!item || typeof item !== "object" || Array.isArray(item)) throw new Error("A row is an object, with fields named as the table's columns.");
  const cells = {};
  for (const column of columns) if (!partial || Object.hasOwn(item, column.name)) cells[column.name] = cellOf(column, item[column.name]);
  return cells;
}

function checkColumns(columns) {
  if (!Array.isArray(columns) || columns.length > MOST_COLUMNS) throw new Error(`A table has up to ${MOST_COLUMNS} columns.`);
  const seen = new Set();
  return columns.map((column) => {
    const name = String(column?.name ?? "").trim();
    if (!COLUMN_NAME.test(name) || RESERVED.has(name)) throw new Error(`${name || "A column"} isn't a column's name: up to 40 letters, numbers and _, starting with a letter, and not id, createdAt or updatedAt.`);
    if (seen.has(name.toLowerCase())) throw new Error(`There are two columns called ${name}.`);
    seen.add(name.toLowerCase());
    const type = COLUMN_TYPES.includes(column?.type) ? column.type : "text";
    return { name, type };
  });
}

const checkName = (name) => {
  const text = String(name ?? "").trim();
  if (!TABLE_NAME.test(text)) throw new Error("A table's name is up to 60 letters, numbers, spaces and _ . -, starting with a letter or number.");
  return text;
};

export class Tables {
  constructor(path = tablesPath()) {
    mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec("PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;");
    this.db.exec(`create table if not exists data_tables (id text primary key, name text not null unique collate nocase, columns text not null, created_at integer not null, updated_at integer not null);
      create table if not exists data_rows (id integer primary key autoincrement, table_id text not null references data_tables(id) on delete cascade, data text not null, created_at integer not null, updated_at integer not null);
      create index if not exists data_rows_table on data_rows(table_id, id);`);
  }

  close() {
    this.db.close();
  }

  /** Several writes as one: all of them, or none. */
  together(work) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = work();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  #shown(record) {
    return { id: record.id, name: record.name, columns: JSON.parse(record.columns), rows: Number(this.db.prepare("select count(*) as n from data_rows where table_id = ?").get(record.id).n), createdAt: new Date(record.created_at).toISOString(), updatedAt: new Date(record.updated_at).toISOString() };
  }

  #row(record) {
    return { id: Number(record.id), ...JSON.parse(record.data), createdAt: new Date(record.created_at).toISOString(), updatedAt: new Date(record.updated_at).toISOString() };
  }

  list() {
    return this.db.prepare("select * from data_tables order by name collate nocase").all().map((record) => this.#shown(record));
  }

  /** A table by its id or its name (whatever its case); what's wrong, otherwise. */
  find(which) {
    const key = String(which ?? "").trim();
    if (!key) throw new Error("Say which data table.");
    const record = this.db.prepare("select * from data_tables where id = ? or name = ? collate nocase").get(key, key);
    if (!record) throw new Error(`There's no data table called ${key.slice(0, 60)}. Make it in the tool's Data tables.`);
    return this.#shown(record);
  }

  create(name, columns = []) {
    const tableName = checkName(name);
    const checked = checkColumns(columns);
    if (this.db.prepare("select count(*) as n from data_tables").get().n >= MOST_TABLES) throw new Error(`A room has up to ${MOST_TABLES} data tables.`);
    if (this.db.prepare("select 1 from data_tables where name = ? collate nocase").get(tableName)) throw new Error(`There's a data table called ${tableName} already.`);
    const id = `table_${randomBytes(6).toString("hex")}`;
    const now = Date.now();
    this.db.prepare("insert into data_tables (id, name, columns, created_at, updated_at) values (?, ?, ?, ?, ?)").run(id, tableName, JSON.stringify(checked), now, now);
    return this.find(id);
  }

  rename(which, name) {
    const table = this.find(which);
    const tableName = checkName(name);
    const other = this.db.prepare("select id from data_tables where name = ? collate nocase").get(tableName);
    if (other && other.id !== table.id) throw new Error(`There's a data table called ${tableName} already.`);
    this.db.prepare("update data_tables set name = ?, updated_at = ? where id = ?").run(tableName, Date.now(), table.id);
    return this.find(table.id);
  }

  remove(which) {
    const table = this.find(which);
    this.together(() => {
      this.db.prepare("delete from data_rows where table_id = ?").run(table.id);
      this.db.prepare("delete from data_tables where id = ?").run(table.id);
    });
    return { removed: table.id };
  }

  /** A column added at the end: rows had nothing in it. */
  addColumn(which, column) {
    const table = this.find(which);
    const columns = checkColumns([...table.columns, column]);
    this.db.prepare("update data_tables set columns = ?, updated_at = ? where id = ?").run(JSON.stringify(columns), Date.now(), table.id);
    return this.find(table.id);
  }

  /** A column taken away, and what its rows had in it. */
  removeColumn(which, name) {
    const table = this.find(which);
    if (!table.columns.some((column) => column.name === name)) throw new Error(`${table.name} has no column called ${name}.`);
    const columns = table.columns.filter((column) => column.name !== name);
    this.together(() => {
      this.db.prepare("update data_tables set columns = ?, updated_at = ? where id = ?").run(JSON.stringify(columns), Date.now(), table.id);
      for (const record of this.db.prepare("select id, data from data_rows where table_id = ?").all(table.id)) {
        const data = JSON.parse(record.data);
        delete data[name];
        this.db.prepare("update data_rows set data = ? where id = ?").run(JSON.stringify(data), record.id);
      }
    });
    return this.find(table.id);
  }

  /** Rows, oldest first: those `match` says yes to (every row without it), from `offset`, at most `limit`, and how many match in all. */
  rows(which, { match = null, limit = 100, offset = 0 } = {}) {
    const table = this.find(which);
    const most = Math.min(Math.max(Math.floor(Number(limit)) || 100, 1), MOST_READ);
    const from = Math.max(Math.floor(Number(offset)) || 0, 0);
    const all = this.db.prepare("select * from data_rows where table_id = ? order by id").all(table.id).map((record) => this.#row(record));
    const matching = match ? all.filter(match) : all;
    return { table, total: matching.length, rows: matching.slice(from, from + most) };
  }

  /** Rows added, each an item with fields named as the columns. */
  insert(which, items) {
    const table = this.find(which);
    const list = Array.isArray(items) ? items : [items];
    if (table.rows + list.length > MOST_ROWS) throw new Error(`A data table has up to ${MOST_ROWS.toLocaleString("en")} rows: ${table.name} has ${table.rows.toLocaleString("en")}.`);
    const cells = list.map((item) => cellsOf(table.columns, item));
    const now = Date.now();
    const ids = this.together(() => cells.map((data) => Number(this.db.prepare("insert into data_rows (table_id, data, created_at, updated_at) values (?, ?, ?, ?)").run(table.id, JSON.stringify(data), now, now).lastInsertRowid)));
    return ids.map((id) => this.#row(this.db.prepare("select * from data_rows where id = ?").get(id)));
  }

  /** The rows `match` says yes to, with `values` set (only the columns given). */
  update(which, match, values) {
    const table = this.find(which);
    const cells = cellsOf(table.columns, values, { partial: true });
    if (!Object.keys(cells).length) throw new Error(`Say what to set: fields named as ${table.name}'s columns.`);
    const chosen = this.rows(table.id, { match, limit: MOST_READ * 10 }).rows;
    const now = Date.now();
    this.together(() => {
      for (const row of chosen) {
        const { id, createdAt, updatedAt, ...data } = row;
        this.db.prepare("update data_rows set data = ?, updated_at = ? where id = ?").run(JSON.stringify({ ...data, ...cells }), now, id);
      }
    });
    return chosen.map((row) => this.#row(this.db.prepare("select * from data_rows where id = ?").get(row.id)));
  }

  /** Each item: changes the rows whose `key` column has its value, or is added when there's none (n8n's upsert). */
  upsert(which, key, items) {
    const table = this.find(which);
    const column = table.columns.find((each) => each.name === key);
    if (!column) throw new Error(`${table.name} has no column called ${key || "(none given)"} to match rows on.`);
    const out = [];
    for (const item of Array.isArray(items) ? items : [items]) {
      const wanted = cellOf(column, item?.[key]);
      if (wanted === null) throw new Error(`Each row needs its ${key}, to find the row it is.`);
      const changed = this.update(table.id, (row) => row[key] === wanted, item);
      if (changed.length) out.push(...changed.map((row) => ({ ...row, action: "changed" })));
      else out.push(...this.insert(table.id, [item]).map((row) => ({ ...row, action: "added" })));
    }
    return out;
  }

  /** The rows `match` says yes to, removed; what they were. */
  delete(which, match) {
    const table = this.find(which);
    const chosen = this.rows(table.id, { match, limit: MOST_READ * 10 }).rows;
    this.together(() => {
      for (const row of chosen) this.db.prepare("delete from data_rows where id = ? and table_id = ?").run(row.id, table.id);
    });
    return chosen;
  }
}

/** What the tool asks (automation.py's tables op): one request, one answer, by row ids rather than tests. */
export function answer(request, path) {
  const tables = new Tables(path);
  try {
    const byIds = (ids) => {
      const wanted = new Set((Array.isArray(ids) ? ids : []).map(Number));
      return (row) => wanted.has(row.id);
    };
    switch (request.action) {
      case "list":
        return { tables: tables.list() };
      case "rows":
        return tables.rows(request.table, { limit: request.limit, offset: request.offset });
      case "create":
        return { table: tables.create(request.name, request.columns ?? []) };
      case "rename":
        return { table: tables.rename(request.table, request.name) };
      case "remove":
        return tables.remove(request.table);
      case "add-column":
        return { table: tables.addColumn(request.table, request.column) };
      case "remove-column":
        return { table: tables.removeColumn(request.table, request.column?.name ?? request.column) };
      case "add-rows":
        return { rows: tables.insert(request.table, request.rows ?? [{}]) };
      case "change-row":
        return { rows: tables.update(request.table, byIds([request.rowId]), request.values ?? {}) };
      case "remove-rows":
        return { rows: tables.delete(request.table, byIds(request.rowIds)) };
      default:
        throw new Error("That isn't something data tables do.");
    }
  } finally {
    tables.close();
  }
}

// Run on its own (by automation.py): the request on its input, the answer on its output.
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  let result;
  try {
    result = answer(JSON.parse(readFileSync(0, "utf8") || "{}"));
  } catch (error) {
    result = { error: error instanceof Error ? error.message : String(error) };
  }
  process.stdout.write(JSON.stringify(result));
}
