import { CELL_CHARS, type DatabaseSchema, type DatabaseTable, type DuckdbListing, type QueryResult, type RowChange, type RowChangeResult, type TableView } from "@codechatter/contracts";

import { MAX_ROWS } from "./database-queries.js";
import { MAX_TABLES } from "./database-schema.js";
import type { RoomSandbox } from "./sandbox.js";
import type { Download } from "./databases.js";
import { askPython, browse, changeFile, openScript } from "./sqlite.js";
import { quoteValue, selectRows, tableName } from "./table-sql.js";

/**
 * DuckDB in the Databases tool (roadmap §14 D): the room's DuckDB files, and SQL over its
 * CSV, Parquet and JSON files, with DuckDB's Python package (in both images; the parquet
 * and json readers are built in, and nothing is downloaded). Like SQLite (sqlite.ts) it
 * runs in the sandbox inside the jail as the room's user, from the room's folder, so
 * `select * from 'data/sales.csv'` reads the room's file; without a path it's an empty
 * database in memory. A file is opened only if it exists. Its scratch space is in /tmp,
 * not the room. Looking (tables, schema, a page of rows) needs no right to run code, and
 * DuckDB takes a table it doesn't know for a file of that name, so a look is kept to the
 * project's folder; the query console, for those with terminal rights, isn't. (A link swapped
 * just as DuckDB opens it would get past, but only a program in the sandbox can do that, and
 * whoever runs one reads all of it anyway.)
 *
 *   files     DuckDB files (by their header) and data files (by their extension), at most
 *             50 and 200, dependency and build folders skipped
 *   tables    a file's tables and views, or without one the data files, by path
 *   schema    the same with their columns, keys, indexes and rows; data files as far as a
 *             few seconds go, since DuckDB has to look inside each
 *   query     each statement in turn; INSERT, UPDATE and DELETE say how many rows changed,
 *             other statements without rows say "Done."
 *   export    a query's rows as CSV
 *   dump      a backup: the file itself, after a checkpoint
 */
const SCRIPT = String.raw`
import csv, json, os, sys, time

request = json.loads(sys.stdin.buffer.readline())
op = request["op"]
SKIP = {"node_modules", ".git", ".venv", "venv", "__pycache__", ".next", ".nuxt", ".svelte-kit", "dist", "build", "target", ".cache", ".npm"}
DATA = (".csv", ".tsv", ".parquet", ".json", ".jsonl", ".ndjson")

def done(value):
    sys.stdout.write(json.dumps(value))
    sys.exit(0)

def cell(value, chars):
    if value is None:
        return None
    if isinstance(value, (bytes, bytearray)):
        return "<%d bytes>" % len(value)
    if isinstance(value, float):
        text = repr(value)
    elif isinstance(value, (list, tuple, dict)):
        text = json.dumps(value, default=str)
    else:
        text = str(value)
    return text if len(text) <= chars else text[:chars] + "…"

def write_csv(cursor):
    out = csv.writer(sys.stdout, lineterminator="\n")
    out.writerow([d[0] for d in cursor.description])
    while True:
        rows = cursor.fetchmany(1000)
        if not rows:
            break
        out.writerows([["\\x" + bytes(v).hex() if isinstance(v, (bytes, bytearray)) else json.dumps(v, default=str) if isinstance(v, (list, dict)) else v for v in row] for row in rows])

def cells(rows):
    chars = request["cells"]["few"] if len(rows) <= request["cells"]["fewRows"] else request["cells"]["many"]
    return [[cell(v, chars) for v in row] for row in rows]

def walk():
    looked = 0
    for root, dirs, files in os.walk("/workspace"):
        dirs[:] = sorted(d for d in dirs if d not in SKIP)
        for name in sorted(files):
            looked += 1
            if looked > 20000:
                return
            yield os.path.join(root, name)

def data_files():
    for full in walk():
        if full.lower().endswith(DATA):
            yield full

if op == "files":
    found, data = [], []
    for full in walk():
        relative = os.path.relpath(full, "/workspace")
        try:
            if full.lower().endswith(DATA):
                if len(data) < 200:
                    data.append({"path": relative, "bytes": os.path.getsize(full)})
                continue
            with open(full, "rb") as handle:
                if handle.read(12)[8:12] == b"DUCK" and len(found) < 50:
                    found.append({"path": relative, "bytes": os.path.getsize(full)})
        except OSError:
            pass
    done({"files": found, "data": data})

if op == "tables" and not request.get("path"):
    done([{"name": os.path.relpath(full, "/workspace"), "detail": full.rsplit(".", 1)[-1].lower()} for full, _ in zip(data_files(), range(200))])

import duckdb

os.makedirs("/tmp/cc-duckdb", exist_ok=True)
os.chdir("/workspace")
config = {"autoinstall_known_extensions": False, "temp_directory": "/tmp/cc-duckdb"}
path, look = request.get("path"), request.get("look")
if path and look:
    path = os.path.realpath(path)
    if not path.startswith("/workspace/"):
        done({"missing": request["path"] + " is a link to something outside the project, which can't be looked at here."})
if path and not os.path.isfile(path):
    done({"missing": request["path"] + " isn't in the sandbox."})
try:
    db = duckdb.connect(path or ":memory:", config=config)
    if look:
        # Links that lead out are refused too. The switch comes last: nothing can be set after it.
        db.execute("set allowed_directories = ['/workspace/']")
        db.execute("set enable_external_access = false")
except Exception as error:
    done({"missing": "Couldn't open " + (request.get("path") or "DuckDB") + ": " + str(error)})

def said(error):
    return "Only files in the project can be looked at here." if look and isinstance(error, duckdb.PermissionException) else str(error)

if op == "tables":
    rows = db.execute("select table_name, table_type from information_schema.tables where table_schema = 'main' order by table_name").fetchall()
    done([dict(name=name, **({"detail": "view"} if kind == "VIEW" else {})) for name, kind in rows])

if op == "schema" and not path:
    until = time.time() + 6
    found = []
    for full, _ in zip(data_files(), range(200)):
        name = os.path.relpath(full, "/workspace")
        table = {"name": name, "detail": full.rsplit(".", 1)[-1].lower(), "rows": None, "columns": [], "indexes": []}
        found.append(table)
        if time.time() > until:
            continue
        source = "'" + name.replace("'", "''") + "'"
        try:
            table["columns"] = [{"name": row[0], "type": row[1], "nullable": True} for row in db.execute("describe select * from " + source).fetchall()]
            if name.lower().endswith(".parquet") or os.path.getsize(full) <= 8 * 1024 * 1024:
                table["rows"] = db.execute("select count(*) from " + source).fetchone()[0]
        except Exception:
            pass  # not a table after all: a package.json, a broken CSV
    done({"tables": found})

if op == "schema":
    def records(query):
        cursor = db.execute(query)
        names = [d[0] for d in cursor.description]
        return [dict(zip(names, row)) for row in cursor.fetchall()]
    here = "database_name = current_database() and not internal"
    tables = [(t["schema_name"], t["table_name"], t["estimated_size"]) for t in records("select * from duckdb_tables() where " + here)]
    tables += [(v["schema_name"], v["view_name"], None) for v in records("select * from duckdb_views() where " + here)]
    tables.sort(key=lambda t: (t[0] != "main", t[0], t[1]))
    columns = records("select * from duckdb_columns() where " + here + " order by column_index")
    constraints = records("select * from duckdb_constraints() where database_name = current_database()")
    indexes = records("select * from duckdb_indexes() where database_name = current_database()")
    found = []
    for schema, name, size in tables[:request["maxTables"]]:
        mine = lambda row: row["schema_name"] == schema and row["table_name"] == name
        keys, links, table_indexes = [], {}, []
        for constraint in filter(mine, constraints):
            on = list(constraint["constraint_column_names"] or [])
            if constraint["constraint_type"] == "PRIMARY KEY":
                keys = on
            if constraint["constraint_type"] in ("PRIMARY KEY", "UNIQUE"):
                table_indexes.append({"name": constraint.get("constraint_name") or constraint["constraint_type"].lower(), "columns": ", ".join(on), "unique": True})
            if constraint["constraint_type"] == "FOREIGN KEY" and constraint.get("referenced_table"):
                for column, to in zip(on, constraint.get("referenced_column_names") or []):
                    links[column] = {"table": constraint["referenced_table"], "column": to}
        for index in filter(mine, indexes):
            table_indexes.append({"name": index["index_name"], "columns": str(index.get("expressions") or "").strip("[]"), "unique": bool(index["is_unique"])})
        entry = {"name": name, "rows": size, "indexes": table_indexes, "columns": []}
        if schema != "main":
            entry["schema"] = schema
        if size is None:
            entry["detail"] = "view"
        for column in filter(mine, columns):
            default = column["column_default"]
            entry["columns"].append({
                "name": column["column_name"], "type": column["data_type"], "nullable": bool(column["is_nullable"]) and column["column_name"] not in keys,
                **({"default": str(default)} if default is not None else {}),
                **({"key": True} if column["column_name"] in keys else {}),
                **({"auto": True} if str(default or "").startswith("nextval(") else {}),
                **({"references": links[column["column_name"]]} if column["column_name"] in links else {}),
            })
        found.append(entry)
    done({"tables": found, **({"more": True} if len(tables) > request["maxTables"] else {})})

if op == "export":
    try:
        write_csv(db.execute(request["query"]))
    except Exception as error:
        sys.exit(str(error))
    sys.exit(0)

if op == "dump":
    # Everything written so far is put in the file itself, which nobody else can write while it's open here.
    db.execute("checkpoint")
    with open(path, "rb") as handle:
        while True:
            chunk = handle.read(1024 * 1024)
            if not chunk:
                break
            sys.stdout.buffer.write(chunk)
    sys.exit(0)

CHANGES = {"INSERT", "UPDATE", "DELETE"}
ROWS = {"SELECT", "EXPLAIN", "PRAGMA", "CALL", "RELATION"}
results = []
try:
    for statement in db.extract_statements(request["query"]):
        kind = getattr(statement.type, "name", "")
        cursor = db.execute(statement.query)
        columns = [d[0] for d in cursor.description or []]
        if kind in CHANGES or (columns == ["Count"] and kind not in ROWS):
            first = cursor.fetchone() if columns == ["Count"] else None
            count = first[0] if first else None
            if kind in CHANGES and count is not None:
                results.append({"type": "message", "text": "%d %s changed." % (count, "row" if count == 1 else "rows")})
            elif kind == "COPY" and count is not None:
                results.append({"type": "message", "text": "%d %s written." % (count, "row" if count == 1 else "rows")})
            else:
                results.append({"type": "message", "text": "Done."})
            continue
        if not columns:
            results.append({"type": "message", "text": "Done."})
            continue
        limit = request["maxRows"]
        rows = cursor.fetchmany(limit + 1)
        result = {"type": "rows", "columns": columns, "rows": cells(rows[:limit])}
        if len(rows) > limit:
            result["truncated"] = True
        results.append(result)
    done({"results": results, "error": None})
except Exception as error:
    done({"results": results, "error": said(error)})
`;

/** The room's DuckDB files and data files, as the sandbox has them. */
export function duckdbFiles(sandbox: RoomSandbox): Promise<DuckdbListing> {
  return askPython<DuckdbListing>(sandbox, SCRIPT, { op: "files" });
}

/** A DuckDB file's tables and views, or (without a path) the room's data files. */
export function duckdbTables(sandbox: RoomSandbox, path: string | undefined, look = false): Promise<DatabaseTable[]> {
  return askPython<DatabaseTable[]>(sandbox, SCRIPT, { op: "tables", path: path ?? null, look });
}

/** The same with their columns, keys, indexes and rows, as for the servers (database-schema.ts). */
export function duckdbSchema(sandbox: RoomSandbox, path: string | undefined): Promise<DatabaseSchema> {
  return askPython<DatabaseSchema>(sandbox, SCRIPT, { op: "schema", path: path ?? null, maxTables: MAX_TABLES, look: true });
}

export async function duckdbQuery(sandbox: RoomSandbox, path: string | undefined, query: string, look = false): Promise<QueryResult> {
  const started = Date.now();
  const answer = await askPython<Omit<QueryResult, "ms">>(sandbox, SCRIPT, { op: "query", path: path ?? null, query, maxRows: MAX_ROWS, cells: CELL_CHARS, look });
  return { ...answer, ms: Date.now() - started };
}

/** A page of a table's rows, or a data file's (DuckDB reads it by its path), with the query to edit in the console. */
export function duckdbPreview(sandbox: RoomSandbox, path: string | undefined, table: { name: string; schema?: string }, view: TableView = {}): Promise<QueryResult> {
  return browse("duckdb", sourceOf(path, table), view, (query) => duckdbQuery(sandbox, path, query, true));
}

const sourceOf = (path: string | undefined, table: { name: string; schema?: string }) => (path ? tableName("duckdb", table) : quoteValue("duckdb", table.name));

/** A whole table (or data file) as CSV, or the rows its filters leave. The tables are read first, so a file that can't be opened says so. */
export async function openDuckdbExport(sandbox: RoomSandbox, path: string | undefined, table: { name: string; schema?: string }, view: TableView): Promise<Download> {
  await duckdbTables(sandbox, path);
  const query = selectRows("duckdb", sourceOf(path, table), { sort: view.sort, filters: view.filters });
  return openScript(sandbox, SCRIPT, { op: "export", path: path ?? null, query }, { name: table.name, extension: "csv", contentType: "text/csv; charset=utf-8" });
}

/** A backup: the DuckDB file itself, whole and at rest. Uploading it to a room puts it back. */
export async function openDuckdbDump(sandbox: RoomSandbox, path: string): Promise<Download> {
  await duckdbTables(sandbox, path);
  return openScript(sandbox, SCRIPT, { op: "dump", path }, { name: path, extension: "duckdb", contentType: "application/octet-stream" });
}

/** Add, change or delete rows of a DuckDB file's table. */
export function duckdbChange(sandbox: RoomSandbox, path: string, table: { name: string; schema?: string }, change: RowChange): Promise<RowChangeResult> {
  return changeFile("duckdb", table, change, (query) => duckdbQuery(sandbox, path, query));
}
