import { CELL_CHARS, PREVIEW_ROWS, type DatabaseSchema, type DatabaseTable, type QueryResult, type RowChange, type RowChangeResult, type SqliteFile, type TableView } from "@codechatter/contracts";
import { once } from "node:events";
import { PassThrough } from "node:stream";

import { MAX_ROWS } from "./database-queries.js";
import { MAX_TABLES } from "./database-schema.js";
import { Collector, type Download, ended, onePage } from "./databases.js";
import { JAIL } from "./plans.js";
import { exitCodeOnceEnded, type ExecHandle, type RoomSandbox } from "./sandbox.js";
import { changedFrom, changeRows, type Dialect, quoteName, RowChangeError, selectRows } from "./table-sql.js";

/** A query (or a search for files) that takes longer than this is stopped. */
const TIMEOUT_SECONDS = 30;
/** Backups and loads get as long as the servers' (databases.ts). */
const LONG_SECONDS = 600;
/** Most of a result that comes back: MAX_ROWS rows of wide text. */
const MAX_OUTPUT_BYTES = 8 * 1024 * 1024;

/**
 * SQLite in the Databases tool (roadmap §14 D): the room's SQLite files, read with
 * Python's sqlite3 (in both images, unlike the sqlite3 command), in the sandbox inside
 * the jail like a Run, as the room's user. It opens files that exist and never makes
 * one. The request comes on stdin as one line of JSON (a file to load follows it), and
 * the answer goes to stdout as JSON, or as SQL for a backup.
 *
 *   files     every file under /workspace that starts with SQLite's header (dependency
 *             and build folders skipped), at most 50
 *   tables    its tables and views
 *   schema    the same with their columns, keys, indexes and rows
 *   query     each statement in turn, rows or how many changed; the first error ends it
 *   export    a query's rows as CSV
 *   dump      a backup as SQL: Python's iterdump, after dropping each table and view, so
 *             loading it again replaces them (as the servers' backups do)
 *   load      SQL run as a script: a seed, or a backup to restore
 */
const SCRIPT = String.raw`
import csv, json, os, sqlite3, sys, urllib.parse

request = json.loads(sys.stdin.buffer.readline())
op = request["op"]
SKIP = {"node_modules", ".git", ".venv", "venv", "__pycache__", ".next", ".nuxt", ".svelte-kit", "dist", "build", "target", ".cache", ".npm"}

def done(value):
    sys.stdout.write(json.dumps(value))
    sys.exit(0)

def cell(value, chars):
    if value is None:
        return None
    if isinstance(value, bytes):
        return "<%d bytes>" % len(value)
    text = repr(value) if isinstance(value, float) else str(value)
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

if op == "files":
    found, looked = [], 0
    for root, dirs, files in os.walk("/workspace"):
        dirs[:] = sorted(d for d in dirs if d not in SKIP)
        for name in sorted(files):
            looked += 1
            if looked > 20000 or len(found) >= 50:
                done(found)
            full = os.path.join(root, name)
            try:
                with open(full, "rb") as handle:
                    if handle.read(16) != b"SQLite format 3\x00":
                        continue
                found.append({"path": os.path.relpath(full, "/workspace"), "bytes": os.path.getsize(full)})
            except OSError:
                pass
    done(found)

path = "/workspace/" + request["path"]
if request.get("look"):
    # Looking needs no right to run code, so it doesn't follow a link that leads out of the project.
    path = os.path.realpath(path)
    if not path.startswith("/workspace/"):
        done({"missing": request["path"] + " is a link to something outside the project, which can't be looked at here."})
if not os.path.isfile(path):
    done({"missing": request["path"] + " isn't in the sandbox."})
try:
    db = sqlite3.connect("file:" + urllib.parse.quote(path) + "?mode=rw", uri=True, timeout=5, isolation_level=None)
    schema = db.execute("select type, name from sqlite_master where type in ('table', 'view') and name not like 'sqlite_%' order by type = 'table', name").fetchall()
except sqlite3.Error as error:
    done({"missing": request["path"] + " isn't a database SQLite can read: " + str(error)})

if op == "tables":
    done([dict(name=name, **({"detail": "view"} if kind == "view" else {})) for kind, name in sorted(schema, key=lambda row: row[1])])

def quoted(name):
    return '"' + name.replace('"', '""') + '"'

if op == "schema":
    counted = os.path.getsize(path) <= 256 * 1024 * 1024
    primary = {}
    for kind, name in schema:
        primary[name] = [c[1] for c in sorted(db.execute("pragma table_info(" + quoted(name) + ")").fetchall(), key=lambda c: c[5]) if c[5]] if kind == "table" else []
    found = []
    for kind, name in sorted(schema, key=lambda row: row[1])[:request["maxTables"] + 1]:
        table = {"name": name, "rows": None, "columns": [], "indexes": []}
        found.append(table)
        if kind == "view":
            table["detail"] = "view"
        try:
            links = {link[3]: link for link in db.execute("pragma foreign_key_list(" + quoted(name) + ")").fetchall()}
            for _, column, type_, required, default, key, hidden in db.execute("pragma table_xinfo(" + quoted(name) + ")").fetchall():
                entry = {"name": column, "type": type_ or "any", "nullable": not required and not key}
                if default is not None:
                    entry["default"] = str(default)
                if key:
                    entry["key"] = True
                # An INTEGER PRIMARY KEY is the row's own number: SQLite fills it in.
                if hidden in (2, 3) or (primary[name] == [column] and (type_ or "").upper() == "INTEGER"):
                    entry["auto"] = True
                if column in links:
                    to = links[column]
                    target = to[4] or (primary.get(to[2]) or ["rowid"])[min(to[1], max(len(primary.get(to[2]) or []) - 1, 0))]
                    entry["references"] = {"table": to[2], "column": target}
                table["columns"].append(entry)
            for index in db.execute("pragma index_list(" + quoted(name) + ")").fetchall():
                columns = [c[2] or "(expression)" for c in db.execute("pragma index_info(" + quoted(index[1]) + ")").fetchall()]
                table["indexes"].append({"name": index[1], "columns": ", ".join(columns), "unique": bool(index[2])})
            if kind == "table" and counted:
                table["rows"] = db.execute("select count(*) from " + quoted(name)).fetchone()[0]
        except sqlite3.Error:
            pass  # a view over a table that's gone, or a virtual table this SQLite can't open
    done({"tables": found[:request["maxTables"]], **({"more": True} if len(found) > request["maxTables"] else {})})

if op == "export":
    try:
        write_csv(db.execute(request["query"]))
    except sqlite3.Error as error:
        sys.exit(str(error))
    sys.exit(0)

if op == "dump":
    out = sys.stdout
    out.write("-- " + request["path"] + ", from CodeChatter. Loading it again replaces these tables and views.\n")
    out.write("BEGIN TRANSACTION;\n")
    for kind, name in schema:
        out.write('DROP %s IF EXISTS "%s";\n' % (kind.upper(), name.replace('"', '""')))
    for i, line in enumerate(db.iterdump()):
        if i == 0 and line == "BEGIN TRANSACTION;":
            continue
        out.write(line + "\n")
    sys.exit(0)

if op == "load":
    data = sys.stdin.buffer.read()
    if data.startswith(b"SQLite format 3\x00"):
        done({"results": [], "error": "That's a SQLite database file. Load a .sql file (a backup from here is one)."})
    if data.startswith(b"\x1f\x8b"):
        done({"results": [], "error": "That's a compressed archive. Load a .sql file."})
    before = db.total_changes
    try:
        db.executescript(data.decode("utf-8", "replace"))
    except sqlite3.Error as error:
        done({"results": [], "error": str(error)})
    count = db.total_changes - before
    done({"results": [{"type": "message", "text": "Loaded: %d %s changed." % (count, "row" if count == 1 else "rows")}], "error": None})

def statements(sql):
    pieces, current = sql.split(";"), ""
    for i, piece in enumerate(pieces):
        current += piece + (";" if i < len(pieces) - 1 else "")
        if sqlite3.complete_statement(current):
            if current.strip().strip(";").strip():
                yield current
            current = ""
    if current.strip():
        yield current

results = []
try:
    for statement in statements(request["query"]):
        cursor = db.execute(statement)
        if cursor.description:
            limit = request["maxRows"]
            rows = cursor.fetchmany(limit + 1)
            result = {"type": "rows", "columns": [d[0] for d in cursor.description], "rows": cells(rows[:limit])}
            if len(rows) > limit:
                result["truncated"] = True
            results.append(result)
        else:
            count = cursor.rowcount
            results.append({"type": "message", "text": ("%d %s changed." % (count, "row" if count == 1 else "rows")) if count >= 0 else "Done."})
    done({"results": results, "error": None})
except sqlite3.Error as error:
    done({"results": results, "error": str(error)})
`;

/** Why a database file couldn't answer (SQLite's here, DuckDB's in duckdb.ts), in words for the room. */
export class FileDatabaseError extends Error {}

/** What the script is asked, as one line of JSON: an `op` and what it needs. */
type Request = { op: string } & Record<string, unknown>;

/**
 * The script, started with the request on stdin, followed by `extra` more bytes (a file
 * to load). As formatters read their text (format.ts), it reads exactly that many: the
 * exec's stdin can't be closed on its own on every Docker.
 */
async function start(sandbox: RoomSandbox, script: string, request: Request, extra: number, seconds: number): Promise<{ handle: ExecHandle; head: Buffer }> {
  const head = Buffer.from(`${JSON.stringify(request)}\n`, "utf8");
  const shell = `n=$1; shift; head -c "$n" | timeout ${seconds} python3 -c "$1"`;
  const handle = await sandbox.exec([JAIL, "sh", "-c", shell, "cc-database", String(head.length + extra), script], { tty: false, stdin: true });
  return { handle, head };
}

/** A Python script's JSON answer, once it has read `input` (if any) after the request; `{ missing }` is a FileDatabaseError. */
export async function askPython<T>(sandbox: RoomSandbox, script: string, request: Request, input?: { chunks: AsyncIterable<Buffer | string>; bytes: number }): Promise<T> {
  const { handle, head } = await start(sandbox, script, request, input?.bytes ?? 0, input ? LONG_SECONDS : TIMEOUT_SECONDS);
  const stdout = new Collector(MAX_OUTPUT_BYTES);
  const stderr = new Collector(16 * 1024);
  handle.demux(stdout, stderr);
  const finished = ended(handle.stream);
  handle.stream.write(head);
  if (input) {
    try {
      for await (const chunk of input.chunks) {
        if (handle.stream.destroyed) break;
        if (!handle.stream.write(Buffer.from(chunk))) await once(handle.stream, "drain");
      }
    } catch {
      // It stopped reading (an error part-way); its answer says why.
    }
  }
  await finished;
  const code = await exitCodeOnceEnded(handle);
  handle.stream.destroy();
  if (code === 124) throw new FileDatabaseError(`It took longer than ${input ? LONG_SECONDS : TIMEOUT_SECONDS} seconds and was stopped.`);
  if (code !== 0 || stdout.cut) throw new FileDatabaseError(stderr.text().trim().split("\n").at(-1) || "The database couldn't answer in the sandbox.");
  const answer = JSON.parse(stdout.text()) as T | { missing: string };
  if (answer && typeof answer === "object" && "missing" in answer) throw new FileDatabaseError(answer.missing);
  return answer as T;
}

/** The room's SQLite files, as the sandbox has them. */
export function sqliteFiles(sandbox: RoomSandbox): Promise<SqliteFile[]> {
  return askPython<SqliteFile[]>(sandbox, SCRIPT, { op: "files" });
}

/** `look`: for someone who may only look, so nothing outside the project. */
export function sqliteTables(sandbox: RoomSandbox, path: string, look = false): Promise<DatabaseTable[]> {
  return askPython<DatabaseTable[]>(sandbox, SCRIPT, { op: "tables", path, look });
}

/** The file's tables with their columns, keys, indexes and rows, as for the servers (database-schema.ts). */
export function sqliteSchema(sandbox: RoomSandbox, path: string): Promise<DatabaseSchema> {
  return askPython<DatabaseSchema>(sandbox, SCRIPT, { op: "schema", path, maxTables: MAX_TABLES, look: true });
}

/** The console: statements in turn, as for the server databases (a QueryResult). */
export async function sqliteQuery(sandbox: RoomSandbox, path: string, query: string, look = false): Promise<QueryResult> {
  const started = Date.now();
  const answer = await askPython<Omit<QueryResult, "ms">>(sandbox, SCRIPT, { op: "query", path, query, maxRows: MAX_ROWS, cells: CELL_CHARS, look });
  return { ...answer, ms: Date.now() - started };
}

/** A page of a table's rows, sorted and filtered, with the query that made it to edit in the console. */
export function sqlitePreview(sandbox: RoomSandbox, path: string, name: string, view: TableView = {}): Promise<QueryResult> {
  return browse("sqlite", quoteName("sqlite", name), view, (query) => sqliteQuery(sandbox, path, query, true));
}

/** A page of rows from a file's table, one row more asked for to know whether there's another page. */
export async function browse(dialect: Dialect, source: string, view: TableView, run: (query: string) => Promise<QueryResult>): Promise<QueryResult> {
  return { ...onePage(await run(selectRows(dialect, source, view, PREVIEW_ROWS + 1))), query: selectRows(dialect, source, view, PREVIEW_ROWS) };
}

/** Add, change or delete a table's rows. References are checked, which SQLite only does when asked. */
export function sqliteChange(sandbox: RoomSandbox, path: string, name: string, change: RowChange): Promise<RowChangeResult> {
  return changeFile("sqlite", { name }, change, (query) => sqliteQuery(sandbox, path, `pragma foreign_keys = on; ${query}`));
}

export async function changeFile(dialect: Dialect, table: { name: string; schema?: string }, change: RowChange, run: (query: string) => Promise<QueryResult>): Promise<RowChangeResult> {
  const query = changeRows(dialect, table, change);
  const { results, error } = await run(query);
  if (error) throw new RowChangeError(error);
  const said = results.at(-1);
  return { changed: said?.type === "message" ? changedFrom(said.text) : 0, query };
}

/**
 * A backup as SQL, streamed as it's written: its file name, the dump, and (when it ends)
 * how it went. The file is checked first, so a missing or unreadable one is a
 * FileDatabaseError before anything is sent.
 */
export async function openSqliteDump(sandbox: RoomSandbox, path: string): Promise<Download> {
  await sqliteTables(sandbox, path);
  return openScript(sandbox, SCRIPT, { op: "dump", path }, { name: path, extension: "sql", contentType: "application/sql" });
}

/** A whole table as CSV, or the rows its filters leave. */
export async function openSqliteExport(sandbox: RoomSandbox, path: string, name: string, view: TableView): Promise<Download> {
  await sqliteTables(sandbox, path);
  const query = selectRows("sqlite", quoteName("sqlite", name), { sort: view.sort, filters: view.filters });
  return openScript(sandbox, SCRIPT, { op: "export", path, query }, { name, extension: "csv", contentType: "text/csv; charset=utf-8" });
}

/** What a script writes, streamed as it comes: a download named after its table or file, and the day. */
export async function openScript(sandbox: RoomSandbox, script: string, request: Request, as: { name: string; extension: string; contentType: string }): Promise<Download> {
  const { handle, head } = await start(sandbox, script, request, 0, LONG_SECONDS);
  const body = new PassThrough();
  const stderr = new Collector(64 * 1024);
  handle.demux(body, stderr);
  const done = ended(handle.stream).then(async () => {
    body.end();
    const exitCode = await exitCodeOnceEnded(handle);
    handle.stream.destroy();
    return { exitCode, stderr: stderr.text().trim() };
  });
  handle.stream.write(head);
  const name = as.name.split("/").at(-1)!.replace(/\.(db|sqlite3?|duckdb|csv|tsv|parquet|jsonl?|ndjson)$/i, "");
  return { file: `${name.replace(/[^\w.-]/g, "_")}-${new Date().toISOString().slice(0, 10)}.${as.extension}`, contentType: as.contentType, body, done };
}

/** Run SQL through the file as a script: a seed, or a backup to restore. `bytes` is exactly how much `input` holds. */
export async function loadIntoSqlite(sandbox: RoomSandbox, path: string, input: AsyncIterable<Buffer | string>, bytes: number): Promise<QueryResult> {
  const started = Date.now();
  const answer = await askPython<Omit<QueryResult, "ms">>(sandbox, SCRIPT, { op: "load", path }, { chunks: input, bytes });
  return { ...answer, ms: Date.now() - started };
}
