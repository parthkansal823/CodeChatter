import {
  DATABASE_KINDS,
  DATABASES,
  PREVIEW_ROWS,
  type DatabaseConnection,
  type DatabaseKind,
  type DatabaseSchema,
  type DatabaseStatus,
  type DatabaseTable,
  type QueryResult,
  type QueryResultSet,
  type RowChange,
  type RowChangeResult,
  type TableView,
} from "@codechatter/contracts";
import { createHmac } from "node:crypto";
import { once } from "node:events";
import { type Duplex, PassThrough, type Readable, type Transform, Writable } from "node:stream";

import {
  capped,
  type ClientOutput,
  dumpCommand,
  loadCommand,
  MAX_ROWS,
  mongoAnswer,
  mongoError,
  parseQueryOutput,
  queryCommand,
  redisPreview,
  redisRows,
  sniff,
  tablesCommand,
  tablesFrom,
  WHOLE,
} from "./database-queries.js";
import { MONGO_SCHEMA, mongoSchema, mysqlCounts, mysqlSchema, mysqlSchemaQuery, POSTGRES_SCHEMA, postgresSchema, REDIS_KEYS, redisSchema } from "./database-schema.js";
import type { Env } from "./env.js";
import { log, messageOf } from "./log.js";
import { PGVECTOR_COMMAND } from "./pgvector.js";
import { exitCodeOnceEnded, type ExecHandle, type RoomSandbox } from "./sandbox.js";
import { exportCommand } from "./table-export.js";
import { changeRows, changedFrom, mongoChange, mongoChanged, mongoRows, redisChange, RowChangeError, selectRows, tableName } from "./table-sql.js";

export const LABEL_KIND = "codechatter.database";
/** Most of a client's output read; a longer answer is cut, and says so. */
const MAX_OUTPUT = 4 * 1024 * 1024;
/** Linux takes 128 KB in one argument, which is how a client gets its query. */
const MAX_QUERY_BYTES = 120_000;
/** Before a client's exit code, at the end of its standard error: it runs in a pipe, whose own exit code is another's. */
const EXIT_MARK = "\x01cc-exit:";

export type Spec = {
  image: string;
  /** The image's own database user. The container runs as it from the start: no root, no capabilities. */
  user: string;
  /** Where the database keeps its files: the room's volume for it. */
  data: string;
  /** What the read-only root needs writable (sockets, temporary files). */
  tmpfs: string[];
  memoryMb: number;
  env: (password: string) => string[];
  cmd?: (password: string) => string[];
  /** Accepting connections as the app user (Docker's health check; the start-up's temporary server doesn't count). */
  health: string;
  database: string;
  url: (password: string) => string;
};

/** Every database: user "app", database "app", the room's password. Checked by test/databases.e2e.mjs. */
export const SPECS: Record<DatabaseKind, Spec> = {
  postgres: {
    image: "postgres:18-alpine",
    user: "70:70",
    data: "/var/lib/postgresql",
    tmpfs: ["/var/run/postgresql", "/tmp"],
    memoryMb: 256,
    env: (password) => ["POSTGRES_USER=app", `POSTGRES_PASSWORD=${password}`, "POSTGRES_DB=app"],
    cmd: () => PGVECTOR_COMMAND,
    health: "pg_isready -h 127.0.0.1 -U app -d app",
    database: "app",
    url: (password) => `postgresql://app:${password}@postgres:5432/app`,
  },
  mysql: {
    image: "mysql:8.4",
    user: "999:999",
    data: "/var/lib/mysql",
    tmpfs: ["/var/run/mysqld", "/tmp"],
    memoryMb: 512,
    env: (password) => [`MYSQL_ROOT_PASSWORD=${password}`, "MYSQL_DATABASE=app", "MYSQL_USER=app", `MYSQL_PASSWORD=${password}`],
    cmd: () => ["--innodb-buffer-pool-size=64M", "--performance-schema=OFF"],
    health: 'mysqladmin ping -h 127.0.0.1 -u app -p"$MYSQL_PASSWORD" --silent',
    database: "app",
    url: (password) => `mysql://app:${password}@mysql:3306/app`,
  },
  mariadb: {
    image: "mariadb:11.8",
    user: "999:999",
    data: "/var/lib/mysql",
    tmpfs: ["/run/mysqld", "/tmp"],
    memoryMb: 384,
    env: (password) => [`MARIADB_ROOT_PASSWORD=${password}`, "MARIADB_DATABASE=app", "MARIADB_USER=app", `MARIADB_PASSWORD=${password}`],
    cmd: () => ["--innodb-buffer-pool-size=64M"],
    health: 'mariadb-admin ping -h 127.0.0.1 -u app -p"$MARIADB_PASSWORD" --silent',
    database: "app",
    url: (password) => `mysql://app:${password}@mariadb:3306/app`,
  },
  mongo: {
    image: "mongo:8.0",
    user: "999:999",
    data: "/data/db",
    tmpfs: ["/data/configdb", "/tmp"],
    memoryMb: 768,
    env: (password) => ["MONGO_INITDB_ROOT_USERNAME=app", `MONGO_INITDB_ROOT_PASSWORD=${password}`],
    cmd: () => ["--wiredTigerCacheSizeGB", "0.25"],
    health: `mongosh --quiet -u app -p "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin --eval 'db.runCommand({ ping: 1 }).ok' | grep -q 1`,
    database: "app",
    url: (password) => `mongodb://app:${password}@mongo:27017/app?authSource=admin`,
  },
  redis: {
    image: "valkey/valkey:9-alpine",
    user: "999:1000",
    data: "/data",
    tmpfs: ["/tmp"],
    memoryMb: 128,
    // valkey-cli reads REDISCLI_AUTH, so the health check needs no password on its command line.
    env: (password) => [`REDISCLI_AUTH=${password}`],
    cmd: (password) => ["valkey-server", "--requirepass", password, "--appendonly", "yes", "--maxmemory", "96mb"],
    health: "valkey-cli ping | grep -q PONG",
    database: "0",
    url: (password) => `redis://default:${password}@redis:6379/0`,
  },
};

/**
 * The room's database password: the same for each of its databases, and
 * derived rather than stored, so every terminal and Run can have it from the
 * start, before any database exists. Rotating SERVICE_SECRET changes it; a
 * database made before that needs its data deleted and starting again.
 */
export function databasePassword(secret: string, roomId: string): string {
  return createHmac("sha256", secret).update(`database:${roomId}`).digest("base64url").slice(0, 24);
}

/** Connection settings for every terminal and Run in the room, whether or not the databases are running. */
export function databaseEnv(password: string): string[] {
  return [
    ...DATABASE_KINDS.map((kind) => `${DATABASES[kind].env}=${SPECS[kind].url(password)}`),
    // The usual name for "the" database, and what psql and the MySQL and MariaDB clients read.
    `DATABASE_URL=${SPECS.postgres.url(password)}`,
    "PGHOST=postgres",
    "PGUSER=app",
    "PGDATABASE=app",
    `PGPASSWORD=${password}`,
    `MYSQL_PWD=${password}`,
  ];
}

/** A file on its way to someone: what it's called, its bytes as they come, and how it ended. */
export type Download = { file: string; contentType: string; body: Readable; done: Promise<{ exitCode: number | null; stderr: string }> };

/** What a driver sees of one database right now. */
export type Observed =
  | { state: "running"; health: "healthy" | "unhealthy" | "starting" }
  /** Being made: scheduled, its image downloading, its container created. */
  | { state: "pending"; detail: string }
  /** It can't start, and won't by trying again on its own (its image can't be had). */
  | { state: "failed"; detail: string }
  /** Asleep with the sandbox, or ended by itself (its exit code says which). */
  | { state: "exited"; exitCode: number | null }
  | { state: "none" };

/**
 * Where a room's databases run: Docker containers on the room's network
 * (docker-databases.ts), or StatefulSets in the room's namespace on
 * Kubernetes (kube-databases.ts). `Databases` does the rest the same way.
 */
export interface DatabaseDriver {
  /** Each database's container or pod, and whether its data is kept. */
  observe(roomId: string): Promise<Map<DatabaseKind, { now: Observed; data: boolean }>>;
  /** Make it the first time (its image downloaded, its data volume made), and start it. */
  bringUp(sandbox: RoomSandbox, kind: DatabaseKind, job: { detail: string }): Promise<void>;
  /** Stop it; the data stays, and it doesn't wake with the sandbox until started again. */
  stop(roomId: string, kind: DatabaseKind): Promise<void>;
  /** Stop it and delete its data. */
  remove(roomId: string, kind: DatabaseKind): Promise<void>;
  /** The room's sandbox went idle: its running databases sleep, data kept. */
  pause(roomId: string): Promise<void>;
  /** The sandbox started: databases that slept with it wake up. */
  resume(roomId: string): Promise<void>;
  /** A client process inside the database's container, as its database user; null when it isn't running. */
  exec(roomId: string, kind: DatabaseKind, cmd: string[], env: string[], stdin: boolean): Promise<ExecHandle | null>;
}

/**
 * One-click databases (roadmap §14 D). Each runs on its own, named after its
 * kind on the room's network, with its data kept on a volume of its own.
 * Hardened like the sandbox: the image's database user from the start, a
 * read-only root, no capabilities, and memory limits.
 *
 * Stop keeps the data. A room's databases sleep when its sandbox idles and
 * wake with it (`pause`, `resume`). The console, the table browser, backups
 * and loads run the database's own client inside it (database-queries.ts).
 */
export class Databases {
  /** Starts in progress, with what each is doing. */
  private readonly jobs = new Map<string, { detail: string }>();
  /** Why the last start failed, until the next start, stop or delete. */
  private readonly failures = new Map<string, string>();

  constructor(
    private readonly driver: DatabaseDriver,
    private readonly env: Env,
  ) {}

  async list(roomId: string): Promise<DatabaseStatus[]> {
    const seen = await this.driver.observe(roomId);
    const password = databasePassword(this.env.SERVICE_SECRET, roomId);
    return DATABASE_KINDS.map((kind): DatabaseStatus => {
      const key = this.key(roomId, kind);
      const status = ((): Pick<DatabaseStatus, "state" | "detail"> => {
        const job = this.jobs.get(key);
        if (job) return { state: "starting", detail: job.detail };
        const failure = this.failures.get(key);
        if (failure) return { state: "failed", detail: failure };
        const { now, data } = seen.get(kind) ?? { now: { state: "none" } as Observed, data: false };
        switch (now.state) {
          case "running":
            if (now.health === "healthy") return { state: "running" };
            if (now.health === "unhealthy") return { state: "failed", detail: "It's running but not answering. Stop it and start it again." };
            return { state: "starting", detail: "Starting up" };
          case "pending":
            return { state: "starting", detail: now.detail };
          case "failed":
            return { state: "failed", detail: now.detail };
          case "exited":
            // 137 and 143 are signals (a stop, a kill) and 255 a Docker restart; anything else is the database's own error.
            if (now.exitCode !== null && ![0, 137, 143, 255].includes(now.exitCode)) {
              return { state: "failed", detail: `It stopped with an error (exit code ${now.exitCode}). Start it again, or delete its data.` };
            }
            return { state: "stopped" };
          case "none":
            return { state: data ? "stopped" : "off" };
        }
      })();
      return { kind, ...status, connection: this.connection(kind, password) };
    });
  }

  /** Start a database (made, with its image downloaded, the first time). Returns at once; `list` follows it. */
  start(sandbox: RoomSandbox, kind: DatabaseKind): void {
    const key = this.key(sandbox.roomId, kind);
    if (this.jobs.has(key)) return;
    this.failures.delete(key);
    const job = { detail: "Starting" };
    this.jobs.set(key, job);
    void this.driver
      .bringUp(sandbox, kind, job)
      .then(() => log.info(`room ${sandbox.roomId}: started its ${kind} database`))
      .catch((error: Error) => {
        log.error(`room ${sandbox.roomId}: ${kind} didn't start`, error);
        this.failures.set(key, `It didn't start: ${messageOf(error)}`);
      })
      .finally(() => this.jobs.delete(key));
  }

  /** Stop a database. Its data stays; it doesn't wake with the sandbox until started again. */
  async stop(roomId: string, kind: DatabaseKind): Promise<void> {
    this.failures.delete(this.key(roomId, kind));
    await this.driver.stop(roomId, kind);
  }

  /** Delete a database and its data. */
  async remove(roomId: string, kind: DatabaseKind): Promise<void> {
    this.failures.delete(this.key(roomId, kind));
    await this.driver.remove(roomId, kind);
    log.info(`room ${roomId}: deleted its ${kind} database`);
  }

  /** Delete a database's data and start it again, empty. */
  async reset(sandbox: RoomSandbox, kind: DatabaseKind): Promise<void> {
    await this.remove(sandbox.roomId, kind);
    this.start(sandbox, kind);
  }

  /** The sandbox went idle: the room's databases sleep (stopped, data kept). */
  async pause(roomId: string): Promise<void> {
    await this.driver.pause(roomId);
  }

  /** The sandbox started: databases that slept with it wake up. */
  async resume(roomId: string): Promise<void> {
    await this.driver.resume(roomId);
  }

  /** A console query, run by the database's own client inside its container (database-queries.ts). */
  async query(roomId: string, kind: DatabaseKind, query: string): Promise<QueryResult> {
    const t0 = Date.now();
    if (Buffer.byteLength(query) > MAX_QUERY_BYTES) return { results: [], error: "That's too long for one query. Put it in a file and load the file instead.", ms: 0 };
    const { cmd, env } = queryCommand(kind, query, databasePassword(this.env.SERVICE_SECRET, roomId));
    const out = await this.exec(roomId, kind, cmd, env);
    if ("down" in out) return { results: [], error: out.down, ms: Date.now() - t0 };
    return { ...parseQueryOutput(kind, out, query), ms: Date.now() - t0 };
  }

  /** A query this code asks for itself: all of the answer, or an error. */
  async ask(roomId: string, kind: "postgres" | "mysql" | "mariadb", query: string): Promise<QueryResultSet[]> {
    const { cmd, env } = queryCommand(kind, query, databasePassword(this.env.SERVICE_SECRET, roomId));
    const out = await this.exec(roomId, kind, cmd, env);
    if ("down" in out) throw new Error(out.down);
    const { results, error } = parseQueryOutput(kind, out, query, WHOLE);
    if (error || out.cut) throw new Error(error ?? `${DATABASES[kind].name} has too many tables to list.`);
    return results;
  }

  /** What it's made of: tables with their columns, keys, indexes and sizes (database-schema.ts). */
  async schema(roomId: string, kind: DatabaseKind): Promise<DatabaseSchema> {
    switch (kind) {
      case "postgres": {
        const [answer] = await this.ask(roomId, kind, POSTGRES_SCHEMA);
        return postgresSchema((answer?.type === "rows" && answer.rows[0]?.[0]) || "[]");
      }
      case "mysql":
      case "mariadb": {
        const sets = await this.ask(roomId, kind, mysqlSchemaQuery(kind));
        const counts = mysqlCounts(sets);
        // Someone may have dropped a table in between: then the estimates do.
        return mysqlSchema(sets, counts ? await this.ask(roomId, kind, counts).catch(() => []) : []);
      }
      case "mongo": {
        const { cmd, env } = queryCommand(kind, MONGO_SCHEMA, databasePassword(this.env.SERVICE_SECRET, roomId));
        const out = await this.exec(roomId, kind, cmd, env);
        if ("down" in out) throw new Error(out.down);
        if (out.exitCode !== 0) throw new Error(mongoError(out.stdout, out.stderr, out.exitCode));
        return mongoSchema(mongoAnswer(out.stdout).value);
      }
      case "redis": {
        const out = await this.exec(roomId, kind, ["valkey-cli", "--no-auth-warning", "--json", "EVAL", REDIS_KEYS, "0"]);
        if ("down" in out) throw new Error(out.down);
        if (out.exitCode !== 0 || !out.stdout.startsWith("[")) throw new Error(out.stderr.trim() || out.stdout.trim() || "Couldn't list its keys.");
        return redisSchema(JSON.parse(out.stdout));
      }
    }
  }

  /** Its tables, views, collections or keys, for the table browser. */
  async tables(roomId: string, kind: DatabaseKind): Promise<DatabaseTable[]> {
    if (kind === "redis") {
      const out = await this.exec(roomId, kind, ["sh", "-c", `valkey-cli --no-auth-warning --scan --count 1000 | head -n ${MAX_ROWS}`]);
      if ("down" in out) throw new Error(out.down);
      return out.stdout.split("\n").filter(Boolean).sort().map((name) => ({ name, detail: "key" }));
    }
    const result = await this.query(roomId, kind, tablesCommand(kind));
    if (result.error) throw new Error(result.error);
    return tablesFrom(kind, result.results);
  }

  /** A page of a table's or collection's rows (as sorted and filtered), or a Redis key's value. */
  async preview(roomId: string, kind: DatabaseKind, table: { name: string; schema?: string } & TableView): Promise<QueryResult> {
    if (kind !== "redis") {
      const page = (limit: number) => (kind === "mongo" ? mongoRows(table.name, table, limit) : selectRows(kind, tableName(kind, table), table, limit));
      // One more than a page, to know whether there's another.
      return { ...onePage(await this.query(roomId, kind, page(PREVIEW_ROWS + 1))), query: page(PREVIEW_ROWS) };
    }
    const t0 = Date.now();
    const typed = await this.exec(roomId, kind, ["sh", "-c", 'valkey-cli --no-auth-warning TYPE "$1"; valkey-cli --no-auth-warning PTTL "$1"', "sh", table.name]);
    if ("down" in typed) return { results: [], error: typed.down, ms: Date.now() - t0 };
    const [type = "none", ttl = "-1"] = typed.stdout.trim().split("\n");
    const how = redisPreview(type);
    if (!how) {
      const text = type === "none" ? "This key doesn't exist any more." : `A ${type} key: look at it with a command in the console.`;
      return { results: [{ type: "message", text }], error: null, ms: Date.now() - t0 };
    }
    const out = await this.exec(roomId, kind, ["valkey-cli", "--no-auth-warning", "--json", ...how.args.map((arg) => (arg === "{key}" ? table.name : arg))]);
    if ("down" in out) return { results: [], error: out.down, ms: Date.now() - t0 };
    const expires = Number(ttl) > 0 ? ` · expires in ${span(Number(ttl))}` : "";
    return { results: [{ type: "message", text: `${type} ${table.name}${expires}` }, capped(how.columns, redisRows(out.stdout.trim(), how.pairs), { rows: type === "hash" ? MAX_ROWS : PREVIEW_ROWS, cells: true })], error: null, ms: Date.now() - t0 };
  }

  /** Add, change or delete rows (documents, keys), found by their key. The database's own words when it refuses. */
  async change(roomId: string, kind: DatabaseKind, table: { name: string; schema?: string }, change: RowChange): Promise<RowChangeResult> {
    if (kind === "redis") {
      const args = redisChange(change);
      const out = await this.exec(roomId, kind, ["valkey-cli", "--no-auth-warning", "--json", ...args]);
      if ("down" in out) throw new Error(out.down);
      const reply = out.stdout.trim();
      if (out.exitCode !== 0 || reply.startsWith("error:")) throw new Error(reply.replace(/^error:/, "") || out.stderr.trim());
      return { changed: reply === '"OK"' ? 1 : Number(reply) || 0, query: args.map((arg) => (/^[\w:.-]+$/.test(arg) ? arg : JSON.stringify(arg))).join(" ") };
    }
    const query = kind === "mongo" ? mongoChange(table.name, change) : changeRows(kind, table, change);
    const { results, error } = await this.query(roomId, kind, query);
    if (error) throw new RowChangeError(reason(error));
    const said = results.at(-1);
    const text = said?.type === "rows" || !said ? "" : said.text;
    return { changed: kind === "mongo" ? mongoChanged(text && JSON.parse(text)) : changedFrom(text), query };
  }

  /** A backup, from the database's own dump tool. */
  openDump(roomId: string, kind: DatabaseKind): Promise<Download | { down: string }> {
    return this.download(roomId, kind, kind, dumpCommand(kind, databasePassword(this.env.SERVICE_SECRET, roomId)));
  }

  /** A whole table to open somewhere else: CSV, or a JSON document per line (table-export.ts). */
  openExport(roomId: string, kind: Exclude<DatabaseKind, "redis">, table: { name: string; schema?: string } & TableView): Promise<Download | { down: string }> {
    return this.download(roomId, kind, table.name, exportCommand(kind, table, databasePassword(this.env.SERVICE_SECRET, roomId)));
  }

  /**
   * What a client prints, streamed as it comes: its file name and type, the
   * bytes, and (when it ends) how it went. "down" when the database isn't running.
   */
  private async download(
    roomId: string,
    kind: DatabaseKind,
    name: string,
    { cmd, env, extension, contentType, through }: { cmd: string[]; env: string[]; extension: string; contentType: string; through?: Transform },
  ): Promise<Download | { down: string }> {
    const handle = await this.driver.exec(roomId, kind, ["timeout", "600", ...cmd], env, false);
    if (!handle) return { down: this.down(kind) };
    const out = new PassThrough();
    const stderr = new Collector(64 * 1024);
    handle.demux(out, stderr);
    const done = ended(handle.stream).then(async () => {
      out.end();
      return { exitCode: await exitCodeOnceEnded(handle), stderr: stderr.text().trim() };
    });
    const day = new Date().toISOString().slice(0, 10);
    return { file: `${roomId.toLowerCase()}-${name.replace(/[^\w.-]/g, "_")}-${day}.${extension}`, contentType, body: through ? out.pipe(through) : out, done };
  }

  /**
   * Run a file through the database's client: a seed or a backup (SQL, a
   * mongosh script or mongodump archive, Redis commands). `bytes` is exactly
   * how much `input` holds; the client reads that much (loadCommand).
   */
  async load(roomId: string, kind: DatabaseKind, input: AsyncIterable<Buffer | string>, bytes: number): Promise<QueryResult> {
    const t0 = Date.now();
    const done = (error: string): QueryResult => ({ results: [], error, ms: Date.now() - t0 });
    const chunks = input[Symbol.asyncIterator]();
    const first = await chunks.next();
    const head = first.done ? Buffer.alloc(0) : Buffer.from(first.value);
    const { archive, rdb } = sniff(head);
    if (rdb) return done("Loading a Redis snapshot (.rdb) isn't supported yet. Load a file of commands instead, one per line.");
    if (archive && kind !== "mongo") return done("That's a compressed archive. Load a .sql file.");
    const { cmd, env } = loadCommand(kind, databasePassword(this.env.SERVICE_SECRET, roomId), bytes, archive);
    const handle = await this.driver.exec(roomId, kind, ["timeout", "600", ...cmd], env, true);
    if (!handle) return done(this.down(kind));
    const stdout = new Collector(64 * 1024);
    const stderr = new Collector(64 * 1024);
    handle.demux(stdout, stderr);
    const finished = ended(handle.stream);
    // Not ended afterwards: the client stops after `bytes`, and on some Docker
    // setups ending our side would close the connection before its answer.
    try {
      handle.stream.write(head);
      for (let next = await chunks.next(); !next.done; next = await chunks.next()) {
        if (handle.stream.destroyed) break;
        if (!handle.stream.write(Buffer.from(next.value))) await once(handle.stream, "drain");
      }
    } catch {
      // The client stopped reading (an error part-way); its answer says why.
    }
    await finished;
    const exitCode = await exitCodeOnceEnded(handle);
    handle.stream.destroy();
    const out = lastLines(stdout.text(), 40);
    const notes = lastLines(stderr.text(), 20);
    if (exitCode !== 0) {
      return { results: out ? [{ type: "value", text: out }] : [], error: exitCode === 124 ? "Loading took longer than 10 minutes and was stopped." : notes || `It failed (exit code ${exitCode}).`, ms: Date.now() - t0 };
    }
    const results: QueryResultSet[] = [];
    if (out) results.push({ type: "value", text: out });
    if (notes) results.push({ type: "message", text: notes });
    results.push({ type: "message", text: `Loaded ${bytes.toLocaleString("en")} bytes.` });
    return { results, error: null, ms: Date.now() - t0 };
  }

  /**
   * Run a client inside the database's container, stopped after 30 seconds (exit code
   * 124), or once it has printed as much as is read: `head` closes the pipe, and the
   * client ends instead of printing a whole table to nobody. "down" when it isn't running.
   */
  private async exec(
    roomId: string,
    kind: DatabaseKind,
    cmd: string[],
    env: string[] = [],
  ): Promise<ClientOutput | { down: string }> {
    const script = `{ timeout 30 "$@"; echo "${EXIT_MARK}$?" >&2; } | head -c ${MAX_OUTPUT}`;
    const handle = await this.driver.exec(roomId, kind, ["sh", "-c", script, "sh", ...cmd], env, false);
    if (!handle) return { down: this.down(kind) };
    const stdout = new Collector(MAX_OUTPUT);
    const stderr = new Collector(64 * 1024);
    handle.demux(stdout, stderr);
    await ended(handle.stream);
    const piped = await exitCodeOnceEnded(handle);
    const said = stderr.text();
    const mark = said.lastIndexOf(EXIT_MARK);
    return {
      stdout: stdout.text(),
      stderr: mark < 0 ? said : said.slice(0, mark),
      exitCode: mark < 0 ? piped : Number.parseInt(said.slice(mark + EXIT_MARK.length), 10),
      cut: stdout.full,
    };
  }

  private down(kind: DatabaseKind): string {
    return `${DATABASES[kind].name} isn't running. Start it first.`;
  }

  private connection(kind: DatabaseKind, password: string): DatabaseConnection {
    const spec = SPECS[kind];
    return {
      host: kind,
      port: DATABASES[kind].port,
      user: kind === "redis" ? "default" : "app",
      password,
      database: spec.database,
      url: spec.url(password),
      env: kind === "postgres" ? [DATABASES[kind].env, "DATABASE_URL"] : [DATABASES[kind].env],
    };
  }

  private key(roomId: string, kind: DatabaseKind): string {
    return `${roomId}:${kind}`;
  }
}

/** Keeps up to `limit` bytes of a stream and drops the rest, noting that it did. */
export class Collector extends Writable {
  private readonly chunks: Buffer[] = [];
  private size = 0;
  cut = false;

  /** As much as it keeps has come: whatever wrote it may have been stopped there. */
  get full(): boolean {
    return this.size >= this.limit;
  }

  constructor(private readonly limit: number) {
    super();
  }

  override _write(chunk: Buffer, _encoding: BufferEncoding, done: () => void): void {
    const room = this.limit - this.size;
    if (chunk.length > room) this.cut = true;
    if (room > 0) {
      const kept = chunk.subarray(0, room);
      this.chunks.push(kept);
      this.size += kept.length;
    }
    done();
  }

  text(): string {
    return Buffer.concat(this.chunks).toString("utf8");
  }

  /** What was kept, as bytes (for output that may not be text). */
  bytes(): Buffer {
    return Buffer.concat(this.chunks);
  }
}

/** Resolves once an exec's stream is over, however it ends. */
export function ended(stream: Duplex): Promise<void> {
  return new Promise((resolve) => {
    stream.on("end", resolve);
    stream.on("close", resolve);
    stream.on("error", () => resolve());
  });
}

/** A page out of an answer that was asked for one row more. */
export function onePage(result: QueryResult): QueryResult {
  const [set] = result.results;
  if (set?.type !== "rows" || set.rows.length <= PREVIEW_ROWS) return result;
  return { ...result, results: [{ ...set, rows: set.rows.slice(0, PREVIEW_ROWS), ...(set.ids && { ids: set.ids.slice(0, PREVIEW_ROWS) }), truncated: true }] };
}

/** A database's refusal without the parts about the statement, which nobody wrote: Postgres's "LINE 1: …" and its arrow. */
function reason(error: string): string {
  const lines = error.split("\n").filter((line) => !/^LINE \d+: |^\s*\^$/.test(line));
  return lines.join(" ").replace(/^ERROR:\s+/, "").replace(/ DETAIL:\s+/, ". ").trim() || error;
}

/** How long is left, roughly: "5 minutes". */
function span(ms: number): string {
  const [count, unit] = ms < 60_000 ? [ms / 1000, "second"] : ms < 3_600_000 ? [ms / 60_000, "minute"] : ms < 86_400_000 ? [ms / 3_600_000, "hour"] : [ms / 86_400_000, "day"];
  const whole = Math.max(1, Math.round(count));
  return `${whole} ${unit}${whole === 1 ? "" : "s"}`;
}

/** The last lines of a client's output, for a summary. */
function lastLines(text: string, count: number): string {
  const lines = text.trim().split("\n");
  return (lines.length > count ? ["…", ...lines.slice(-count)] : lines).join("\n").trim();
}
