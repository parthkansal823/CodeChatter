import { CELL_CHARS, PREVIEW_ROWS, type DatabaseKind, type DatabaseTable, type QueryResultSet } from "@codechatter/contracts";

import { trimEndOf } from "./judge.js";
import { splitScript } from "./mongo-script.js";

/**
 * The query console and table browser (roadmap §14 D). Queries run inside each
 * database's own container with its own client, so nothing new is exposed:
 * these build the client's command line and read what it prints. The query is
 * always one argument, never part of a shell script.
 */

/** Most rows a result shows; anything past it is counted as truncated. */
export const MAX_ROWS = 500;
/** How much of a result is kept: the console's own limits, or all of it for what this code reads itself (a schema). */
export type Limits = { rows: number; cells: boolean };
const CONSOLE: Limits = { rows: MAX_ROWS, cells: true };
export const WHOLE: Limits = { rows: Infinity, cells: false };
/** Printed by mongosh between what a script printed itself and its answer. */
const MONGO_ANSWER = "\x01cc-answer";
/** The answer of a script whose last statement has no value. */
const MONGO_DONE = "\x01cc-done";
/** How psql prints NULL here: a control character no real value starts with. */
const PG_NULL = "\x1a";

/** The client command for a console query, run as the database's own user inside its container. */
export function queryCommand(kind: DatabaseKind, query: string, password: string): { cmd: string[]; env: string[] } {
  switch (kind) {
    case "postgres": {
      // psql's own commands (\dt, \d pets) answer in its layout, headings and all: shown as it prints them.
      const layout = isPsqlCommand(query) ? [] : ["-A", "-F", "\x1f", "-R", "\x1e", "-P", "footer=on", "-P", `null=${PG_NULL}`];
      return {
        // FETCH_COUNT: rows are printed as they come instead of the whole answer being held in the container's memory first.
        cmd: ["psql", "-X", "-v", "ON_ERROR_STOP=1", "-v", "FETCH_COUNT=500", ...layout, "-U", "app", "-d", "app", "-c", query],
        env: [`PGPASSWORD=${password}`, "PGOPTIONS=-c statement_timeout=30s"],
      };
    }
    // --quick prints each row as it comes, too. Binary values are printed as 0x00FF.
    case "mysql":
      return { cmd: ["mysql", "--xml", "-vv", "--quick", "--binary-as-hex", "--init-command=SET SESSION max_execution_time=30000", "-u", "app", "app", "-e", query], env: [`MYSQL_PWD=${password}`] };
    case "mariadb":
      return { cmd: ["mariadb", "--xml", "-vv", "--quick", "--binary-as-hex", "--init-command=SET SESSION max_statement_time=30", "-u", "app", "app", "-e", query], env: [`MYSQL_PWD=${password}`] };
    case "mongo":
      return {
        cmd: ["sh", "-c", 'exec mongosh --quiet --norc "$CC_MONGO_URL" --json=relaxed --eval "$1"', "sh", mongoEval(query)],
        env: [mongoEnv(password)],
      };
    case "redis":
      // valkey-cli reads one command per line from stdin, quotes and all; the password is in REDISCLI_AUTH.
      return { cmd: ["sh", "-c", 'printf "%s\\n" "$1" | valkey-cli --no-auth-warning --json', "sh", redisCommands(query).join("\n")], env: [] };
  }
}

/** A command of psql's own rather than SQL. */
const isPsqlCommand = (query: string) => query.trimStart().startsWith("\\");

/** One Redis command per line; empty lines and # comments are left out. */
function redisCommands(query: string): string[] {
  return query
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"));
}

/** What people type at mongosh's prompt that a script can't say. */
const MONGO_WORDS: Record<string, string> = {
  "show collections": "db.getCollectionNames()",
  "show tables": "db.getCollectionNames()",
  "show dbs": "db.adminCommand({ listDatabases: 1 }).databases",
  "show databases": "db.adminCommand({ listDatabases: 1 }).databases",
};

/**
 * A mongosh script, its last value printed as JSON after a marker (what the
 * script prints itself comes before it). A cursor (find, aggregate) can't be
 * printed, so it's read into an array first: one more document than shown, to
 * tell whether there were more. A limit the query has itself still counts.
 */
export function mongoEval(script: string): string {
  const { before, last } = splitScript(MONGO_WORDS[trimEndOf(script.trim(), ";").toLowerCase()] ?? script);
  return [
    ...before.map((statement) => `${statement};`),
    `const __cc = ${last === null ? JSON.stringify(MONGO_DONE) : `(${last}\n)`};`,
    `const __ccRows = [];`,
    `const __ccMany = __cc !== null && typeof __cc === "object" && typeof __cc.hasNext === "function" && typeof __cc.next === "function";`,
    `if (__ccMany) while (__ccRows.length < ${MAX_ROWS + 1} && __cc.hasNext()) __ccRows.push(__cc.next());`,
    `print(${JSON.stringify(MONGO_ANSWER)});`,
    `__ccMany ? __ccRows : __cc === undefined ? ${JSON.stringify(MONGO_DONE)} : __cc`,
  ].join("\n");
}

/**
 * A backup: the client's dump on its standard output. The SQL dumps replace
 * what they hold when loaded again (pg_dump --clean, mysqldump's DROP TABLE),
 * so a backup restores by running it. Redis gives its RDB snapshot.
 */
export function dumpCommand(kind: DatabaseKind, password: string): { cmd: string[]; env: string[]; extension: string; contentType: string } {
  switch (kind) {
    case "postgres":
      return {
        cmd: ["pg_dump", "-U", "app", "-d", "app", "--clean", "--if-exists", "--no-owner", "--no-privileges"],
        env: [`PGPASSWORD=${password}`],
        extension: "sql",
        contentType: "application/sql",
      };
    case "mysql":
      return { cmd: ["mysqldump", "-u", "app", "--single-transaction", "--no-tablespaces", "app"], env: [`MYSQL_PWD=${password}`], extension: "sql", contentType: "application/sql" };
    case "mariadb":
      return { cmd: ["mariadb-dump", "-u", "app", "--single-transaction", "app"], env: [`MYSQL_PWD=${password}`], extension: "sql", contentType: "application/sql" };
    case "mongo":
      return { cmd: ["sh", "-c", 'exec mongodump --uri="$CC_MONGO_URL" --archive --gzip --quiet'], env: [mongoEnv(password)], extension: "archive.gz", contentType: "application/gzip" };
    case "redis":
      return { cmd: ["valkey-cli", "--no-auth-warning", "--rdb", "-"], env: [], extension: "rdb", contentType: "application/octet-stream" };
  }
}

/**
 * Run a file through the database's client: SQL, a mongosh script or a
 * mongodump archive, or Redis commands. The client reads exactly `bytes` from
 * standard input (head -c): the exec's stdin can't be closed on its own on
 * every Docker, so the client gets its end of input this way.
 */
export function loadCommand(kind: DatabaseKind, password: string, bytes: number, archive: boolean): { cmd: string[]; env: string[] } {
  const piped = (client: string) => ["sh", "-c", `head -c "$1" | ${client}`, "sh", String(bytes)];
  switch (kind) {
    case "postgres":
      return { cmd: piped("psql -X -q -v ON_ERROR_STOP=1 -o /dev/null -U app -d app -f -"), env: [`PGPASSWORD=${password}`] };
    case "mysql":
      return { cmd: piped("mysql -u app app"), env: [`MYSQL_PWD=${password}`] };
    case "mariadb":
      return { cmd: piped("mariadb -u app app"), env: [`MYSQL_PWD=${password}`] };
    case "mongo":
      return { cmd: piped(archive ? 'mongorestore --uri="$CC_MONGO_URL" --archive --gzip --drop --quiet' : 'mongosh --quiet --norc "$CC_MONGO_URL"'), env: [mongoEnv(password)] };
    case "redis":
      return { cmd: piped("valkey-cli --no-auth-warning"), env: [] };
  }
}

/** What kind of file a load is, from its first bytes: a gzip archive (mongodump), or a Redis snapshot. */
export function sniff(head: Buffer): { archive: boolean; rdb: boolean } {
  return { archive: head[0] === 0x1f && head[1] === 0x8b, rdb: head.subarray(0, 5).toString("latin1") === "REDIS" };
}

/**
 * The connection for Mongo's clients, in their environment: they take no
 * password from one of their own, and a command line is easier to see (in the
 * container's process list, or a cluster's audit log of execs).
 */
function mongoEnv(password: string): string {
  return `CC_MONGO_URL=mongodb://app:${password}@127.0.0.1:27017/app?authSource=admin`;
}

/** What a client printed. `cut`: there was more than is read, and the client was stopped there. */
export type ClientOutput = { stdout: string; stderr: string; exitCode: number | null; cut: boolean };

/** The console's answer from what the client printed. */
export function parseQueryOutput(kind: DatabaseKind, { stdout, stderr, exitCode, cut }: ClientOutput, query: string, limits: Limits = CONSOLE): { results: QueryResultSet[]; error: string | null } {
  const error = exitCode === 0 || cut ? null : clientError(stderr, exitCode);
  switch (kind) {
    case "postgres": {
      // What it had to say without failing: "NOTICE: …, skipping", or that \d found nothing.
      const notes = error || cut ? [] : messages(stderr);
      if (isPsqlCommand(query)) return { results: [...(stdout.trim() ? [{ type: "value" as const, text: stdout.trimEnd() }] : []), ...notes], error };
      return tooLong({ results: [...notes, ...parsePsql(stdout, cut, limits)], error }, cut);
    }
    case "mysql":
    case "mariadb":
      return tooLong({ results: parseMysqlXml(stdout, cut, limits), error }, cut);
    case "mongo":
      return cut ? tooLong({ results: [], error }, true) : parseMongo(stdout, stderr, exitCode);
    case "redis":
      return tooLong({ results: [parseValkey(stdout, query)], error }, cut);
  }
}

/** A cut answer shows the rows it has; with none (one huge value), it says what to do. */
function tooLong(answer: { results: QueryResultSet[]; error: string | null }, cut: boolean): { results: QueryResultSet[]; error: string | null } {
  if (!cut || answer.results.some((set) => set.type === "rows" && set.rows.length > 0)) return answer;
  return { ...answer, error: "The answer is too long to show. Ask for less of it: fewer rows or fewer columns." };
}

/**
 * psql in unaligned mode: fields split by \x1f and records by \x1e, so values
 * with newlines stay whole. Each table ends with its "(N rows)" footer; the
 * other lines are statements' status ("INSERT 0 1"). An answer that was cut
 * ends without its footer, and its last row may be half there: it's left out.
 */
export function parsePsql(out: string, cut = false, limits = CONSOLE): QueryResultSet[] {
  const sets: QueryResultSet[] = [];
  const footer = /\x1e\(\d+ rows?\)\n/;
  let rest = out;
  for (let m = footer.exec(rest); m; m = footer.exec(rest)) {
    sets.push(...psqlTable(rest.slice(0, m.index), limits));
    rest = rest.slice(m.index + m[0].length);
  }
  if (cut && rest.includes("\x1e")) sets.push(...psqlTable(rest.slice(0, rest.lastIndexOf("\x1e")), limits, true));
  else sets.push(...messages(rest));
  return sets;
}

/** The status lines before a table, then the table: its header and rows up to its footer. */
function psqlTable(chunk: string, limits: Limits, more = false): QueryResultSet[] {
  const first = chunk.indexOf("\x1e");
  const head = (first < 0 ? chunk : chunk.slice(0, first)).split("\n");
  const header = head.pop() ?? "";
  const records = first < 0 ? [] : chunk.slice(first + 1).split("\x1e");
  const rows = records.map((record) => record.split("\x1f").map((v) => (v === PG_NULL ? null : v)));
  return [...messages(head.join("\n")), capped(header.split("\x1f"), rows, limits, more)];
}

/**
 * mysql and mariadb with --xml -vv: each statement is echoed between dashed
 * lines, then comes its result set as XML ("Empty set" when it has no rows) or
 * its status ("Query OK, 2 rows affected"). When the answer was cut, the last
 * result set has the rows that came whole.
 */
export function parseMysqlXml(out: string, cut = false, limits = CONSOLE): QueryResultSet[] {
  const lines = out.split("\n");
  const sets: QueryResultSet[] = [];
  const dashes = (line: string | undefined) => line !== undefined && /^-{14}$/.test(line);
  for (let i = 0; i < lines.length; i++) {
    if (!dashes(lines[i])) continue;
    let end = i + 1;
    while (end < lines.length && !dashes(lines[end])) end++; // the echoed statement
    let next = end + 1;
    while (next < lines.length && !dashes(lines[next])) next++;
    const body = lines.slice(end + 1, next).join("\n");
    // A comment on its own is a statement to mysql, answered "0 rows affected": nobody asked anything.
    if (onlyComment(lines.slice(i + 1, end).join("\n"))) {
      i = next - 1;
      continue;
    }
    if (body.includes("<resultset")) sets.push(xmlRows(body, limits, cut && next >= lines.length));
    else {
      const text = body
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line && line !== "Bye")
        .join(" · ");
      if (text) sets.push({ type: "message", text });
    }
    i = next - 1;
  }
  return sets;
}

/** Whether a statement is nothing but comments. MySQL runs what's inside /*! … *\/. */
function onlyComment(statement: string): boolean {
  let at = 0;
  const past = (end: string) => {
    const found = statement.indexOf(end, at);
    at = found < 0 ? statement.length : found + end.length;
    return found >= 0;
  };
  for (let some = false; ; some = true) {
    while (/\s/.test(statement[at] ?? "")) at++;
    if (at >= statement.length) return some;
    if (statement[at] === "#" || statement.startsWith("--", at)) past("\n");
    else if (!statement.startsWith("/*", at) || statement[at + 2] === "!" || !past("*/")) return false;
  }
}

/**
 * What's between each `open` and the `close` after it. Not a pattern: what's here can be made by whoever wrote the query, and where a close is missing a pattern
 * looks for it again from every open. Four megabytes of those would hold up the runner, which is every room's, for minutes.
 */
function* between(text: string, open: string, close: string): Generator<string> {
  for (let at = text.indexOf(open); at >= 0; ) {
    const end = text.indexOf(close, at + open.length);
    if (end < 0) return;
    yield text.slice(at + open.length, end);
    at = text.indexOf(open, end + close.length);
  }
}

function xmlRows(xml: string, limits: Limits, more: boolean): QueryResultSet {
  let columns: string[] = [];
  const rows: (string | null)[][] = [];
  for (const row of between(xml, "<row>", "</row>")) {
    const read = mysqlRow(row);
    if (columns.length === 0) columns = read.columns;
    rows.push(read.values);
  }
  return capped(columns, rows, limits, more);
}

/** One row's fields out of the MySQL clients' XML: their names, and their values (NULL is its own thing there). */
export function mysqlRow(xml: string): { columns: string[]; values: (string | null)[] } {
  const row: ReturnType<typeof mysqlRow> = { columns: [], values: [] };
  const add = (name: string, value: string | null) => (row.columns.push(unescapeXml(name)), row.values.push(value === null ? null : unescapeXml(value)));
  const [OPEN, NULL, CLOSE] = ['<field name="', ' xsi:nil="true" />', "</field>"];
  for (let at = xml.indexOf(OPEN); at >= 0; at = xml.indexOf(OPEN, at)) {
    const quote = xml.indexOf('"', at + OPEN.length);
    if (quote < 0) break;
    const name = xml.slice(at + OPEN.length, quote);
    at = quote + 1;
    if (xml.startsWith(NULL, at)) add(name, null);
    else if (xml[at] === ">") {
      const end = xml.indexOf(CLOSE, at);
      if (end < 0) break;
      add(name, xml.slice(at + 1, end));
      at = end + CLOSE.length;
    }
  }
  return row;
}

function unescapeXml(text: string): string {
  return text.replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-f]+);/gi, (_, entity: string) => {
    if (entity[0] === "#") return String.fromCodePoint(entity[1] === "x" || entity[1] === "X" ? Number.parseInt(entity.slice(2), 16) : Number(entity.slice(1)));
    return { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" }[entity.toLowerCase()] ?? "";
  });
}

/**
 * mongosh --json: the answer as relaxed Extended JSON. A list of documents
 * becomes a table (top-level fields as columns, and each document's _id to find
 * it by); anything else is shown as JSON. What the script printed itself comes
 * first. A failure prints the error as JSON too.
 */
export function parseMongo(stdout: string, stderr: string, exitCode: number | null): { results: QueryResultSet[]; error: string | null } {
  const { printed, value } = mongoAnswer(stdout);
  const results: QueryResultSet[] = printed ? [{ type: "value", text: printed }] : [];
  if (exitCode !== 0) return { results: [], error: mongoError(stdout, stderr, exitCode) };
  if (value === undefined || value === MONGO_DONE) return { results: printed ? results : [{ type: "message", text: "Done." }], error: null };
  if (Array.isArray(value) && value.length > 0 && value.every((doc) => typeof doc === "object" && doc !== null && !Array.isArray(doc))) {
    const docs = value as Record<string, unknown>[];
    const columns = [...new Set(docs.flatMap((doc) => Object.keys(doc)))].slice(0, 50);
    const table = capped(columns, docs.map((doc) => columns.map((column) => cell(doc[column]))));
    if (table.type === "rows" && docs.every((doc) => "_id" in doc)) table.ids = docs.slice(0, table.rows.length).map((doc) => JSON.stringify(doc._id));
    return { results: [...results, table], error: null };
  }
  return { results: [...results, { type: "value", text: clip(JSON.stringify(value, null, 2), CELL_CHARS.few) }], error: null };
}

/** A script's own printing, and its answer after the marker (undefined when it never got there). */
export function mongoAnswer(stdout: string): { printed: string; value: unknown } {
  const at = stdout.lastIndexOf(MONGO_ANSWER);
  if (at < 0) return { printed: stdout.trim(), value: undefined };
  try {
    return { printed: stdout.slice(0, at).trim(), value: JSON.parse(stdout.slice(at + MONGO_ANSWER.length)) };
  } catch {
    return { printed: stdout.slice(0, at).trim(), value: undefined };
  }
}

/** mongosh prints an error as JSON, after anything the script had printed: its message, or the client's own words. */
export function mongoError(stdout: string, stderr: string, exitCode: number | null): string {
  if (exitCode === 124) return clientError(stderr, exitCode);
  // A script can print any number of lines that start like one. Its error is within the first of them, or the client's own words do.
  for (let from = stdout.indexOf("{"), tries = 0; from >= 0 && tries < 1000; from = stdout.indexOf("\n{", from + 1), tries++) {
    try {
      const error = JSON.parse(stdout.slice(from)) as { message?: unknown };
      if (error.message !== undefined) return String(error.message).split("\n")[0]!;
    } catch {
      // Something the script printed; the error is further on.
    }
  }
  return clientError(stderr || stdout, exitCode);
}

/** A document's field as table text: strings as they are, ids and dates by their value, the rest as JSON. */
function cell(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value === "string") return value;
  if (typeof value === "object") {
    const keys = Object.keys(value);
    if (keys.length === 1 && (keys[0] === "$oid" || keys[0] === "$date")) return String((value as Record<string, unknown>)[keys[0]]);
  }
  return JSON.stringify(value);
}

/** valkey-cli --json reading commands from stdin: one JSON reply per line, `error:"…"` for a failed one. */
export function parseValkey(stdout: string, query: string): QueryResultSet {
  const commands = redisCommands(query);
  const replies = stdout.split("\n").filter((line) => line.length > 0);
  const rows = commands.map((command, i) => {
    const reply = replies[i] ?? "";
    if (reply.startsWith("error:")) return [command, `(error) ${jsonText(reply.slice(6))}`];
    return [command, jsonText(reply)];
  });
  return capped(["Command", "Reply"], rows);
}

/** A JSON reply as people read it: strings without their quotes. */
function jsonText(json: string): string {
  try {
    const value: unknown = JSON.parse(json);
    return typeof value === "string" ? value : JSON.stringify(value);
  } catch {
    return json;
  }
}

/** The tables, views, collections or keys of a database: the command and how to read its answer. */
export function tablesCommand(kind: DatabaseKind): string {
  switch (kind) {
    case "postgres":
      return "select table_schema, table_name, table_type from information_schema.tables where table_schema not in ('pg_catalog', 'information_schema') order by table_schema <> 'public', 1, 2";
    case "mysql":
    case "mariadb":
      return "select table_name, table_type from information_schema.tables where table_schema = database() order by table_name";
    case "mongo":
      return "db.getCollectionNames().sort()";
    case "redis":
      return "";
  }
}

export function tablesFrom(kind: DatabaseKind, result: QueryResultSet[]): DatabaseTable[] {
  const rows = result.find((set) => set.type === "rows");
  if (kind === "mongo") {
    const value = result.find((set) => set.type === "value");
    return value ? (JSON.parse(value.text) as string[]).map((name) => ({ name, detail: "collection" })) : [];
  }
  if (!rows || rows.type !== "rows") return [];
  if (kind === "postgres") {
    return rows.rows.map(([schema, name, type]) => ({ name: name ?? "", ...(schema !== "public" && { schema: schema ?? "" }), ...(type === "VIEW" && { detail: "view" }) }));
  }
  return rows.rows.map(([name, type]) => ({ name: name ?? "", ...(type === "VIEW" && { detail: "view" }) }));
}

/** For a Redis key: the command that shows its value, by its type, and the columns of the answer. One more than a page is asked for, to know whether there are others. */
export function redisPreview(type: string): { args: string[]; columns: string[]; pairs: boolean } | null {
  switch (type) {
    case "string":
      return { args: ["GET", "{key}"], columns: ["Value"], pairs: false };
    case "hash":
      return { args: ["HGETALL", "{key}"], columns: ["Field", "Value"], pairs: true };
    case "list":
      return { args: ["LRANGE", "{key}", "0", String(PREVIEW_ROWS)], columns: ["Value"], pairs: false };
    case "set":
      return { args: ["SRANDMEMBER", "{key}", String(PREVIEW_ROWS + 1)], columns: ["Member"], pairs: false };
    case "zset":
      return { args: ["ZRANGE", "{key}", "0", String(PREVIEW_ROWS), "WITHSCORES"], columns: ["Member", "Score"], pairs: true };
    case "stream":
      // The newest first: that's what a stream is watched for.
      return { args: ["XREVRANGE", "{key}", "+", "-", "COUNT", String(PREVIEW_ROWS + 1)], columns: ["ID", "Fields"], pairs: true };
    default:
      return null;
  }
}

/** Rows from a Redis preview reply (a JSON value from valkey-cli --json). */
export function redisRows(reply: string, pairs: boolean): (string | null)[][] {
  let value: unknown;
  try {
    value = JSON.parse(reply);
  } catch {
    return [[reply]];
  }
  if (typeof value === "string") return [[value]];
  if (Array.isArray(value)) {
    if (!pairs) return value.map((item) => [typeof item === "string" ? item : JSON.stringify(item)]);
    const text = (item: unknown) => (item === null || item === undefined ? null : typeof item === "string" ? item : JSON.stringify(item));
    // A sorted set's members come as pairs of their own; a client on the older protocol gives one flat list.
    if (value.every((item) => Array.isArray(item) && item.length === 2)) return (value as unknown[][]).map((pair) => pair.map(text));
    const rows: (string | null)[][] = [];
    for (let i = 0; i + 1 < value.length; i += 2) rows.push([text(value[i]), text(value[i + 1])]);
    return rows;
  }
  if (value && typeof value === "object") return Object.entries(value).map(([k, v]) => [k, typeof v === "string" ? v : JSON.stringify(v)]);
  return [[value === null ? null : String(value)]];
}

/** Rows as they're sent: no more than the limit, and long values cut (nearly whole when there are only a few rows). `more`: there were others. */
export function capped(columns: string[], rows: (string | null)[][], limits = CONSOLE, more = false): QueryResultSet {
  const shown = rows.slice(0, limits.rows);
  const chars = shown.length <= CELL_CHARS.fewRows ? CELL_CHARS.few : CELL_CHARS.many;
  return {
    type: "rows",
    columns,
    rows: limits.cells ? shown.map((row) => row.map((value) => value && clip(value, chars))) : shown,
    ...((more || rows.length > shown.length) && { truncated: true }),
  };
}

const clip = (text: string, chars: number) => (text.length > chars ? `${text.slice(0, chars)}…` : text);

function messages(text: string): QueryResultSet[] {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => ({ type: "message", text: line }));
}

/** The client's own words for what went wrong, without its noise. */
function clientError(stderr: string, exitCode: number | null): string {
  if (exitCode === 124) return "The query took longer than 30 seconds and was stopped.";
  const lines = stderr
    .split("\n")
    .map((line) => line.trimEnd())
    .filter((line) => line && !/^(mysql|mariadb): \[Warning\]/.test(line));
  return lines.join("\n").replace(/^ERROR \d+ \(\w+\) at line \d+: /, "") || `The query failed (exit code ${exitCode}).`;
}
