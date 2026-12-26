/** What the Databases tool knows about each kind of database: its look, its words, and the language its queries are in. */
import { DATABASES, type DatabaseKind } from "@codechatter/contracts";
import { Braces, Database, FileSpreadsheet, HardDrive, Leaf, type LucideIcon, Zap } from "lucide-react";

import type { Tone } from "@/components/ui/icon-tile";

export type Engine = DatabaseKind | "sqlite" | "duckdb";
export type QueryLanguage = "sql" | "javascript" | "plaintext";

type EngineInfo = {
  name: string;
  icon: LucideIcon;
  tone: Tone;
  /** When you'd pick it, in one line. */
  purpose: string;
  language: QueryLanguage;
  /** What its things are called: tables, collections, keys. */
  things: { one: string; many: string };
  /** What a new console starts with. */
  first: string;
  hint: string;
  /** Put before a statement, shows how the database would run it. Null where there's no such thing. */
  explain: string | null;
  /** What makes an empty table, collection or key, to change and run. */
  create: string;
};

const tables = { one: "table", many: "Tables" };
const createTable = (id: string, made: string) => `create table notes (\n  id ${id},\n  title text not null,\n  done boolean not null default false,\n  created_at ${made}\n);`;
const sql = { language: "sql", things: tables, hint: "SQL. Several statements run in order; select some to run only those." } as const;

export const ENGINES: Record<Engine, EngineInfo> = {
  postgres: { ...sql, name: DATABASES.postgres.name, icon: Database, tone: "blue", purpose: "Tables and SQL. The one to pick if you're not sure.", first: "select now();", explain: "explain", create: createTable("integer generated always as identity primary key", "timestamptz not null default now()") },
  mysql: { ...sql, name: DATABASES.mysql.name, icon: Database, tone: "teal", purpose: "Tables and SQL, as WordPress and most web hosts have it.", first: "select now();", explain: "explain format=tree", create: createTable("integer auto_increment primary key", "timestamp not null default current_timestamp") },
  mariadb: { ...sql, name: DATABASES.mariadb.name, icon: Database, tone: "violet", purpose: "MySQL's open-source sibling. Works with the same drivers.", first: "select now();", explain: "explain", create: createTable("integer auto_increment primary key", "timestamp not null default current_timestamp") },
  mongo: {
    name: DATABASES.mongo.name,
    icon: Leaf,
    tone: "green",
    purpose: "Documents instead of tables. No columns to plan first.",
    language: "javascript",
    things: { one: "collection", many: "Collections" },
    first: "db.getCollectionNames()",
    hint: "mongosh, like db.users.find({ age: { $gt: 30 } }). The last statement's answer is shown.",
    explain: null,
    create: 'db.notes.insertOne({ title: "The first note", done: false, createdAt: new Date() })',
  },
  redis: {
    name: DATABASES.redis.name,
    icon: Zap,
    tone: "red",
    purpose: "Keys and values in memory: caches, sessions, queues.",
    language: "plaintext",
    things: { one: "key", many: "Keys" },
    first: "PING",
    hint: "One command per line, like GET greeting. Lines starting with # are left out.",
    explain: null,
    create: 'SET greeting "hello"',
  },
  sqlite: { ...sql, name: "SQLite", icon: HardDrive, tone: "slate", purpose: "A whole database in one file.", first: "select sqlite_version();", explain: "explain query plan", create: createTable("integer primary key", "text not null default current_timestamp") },
  duckdb: { ...sql, name: "DuckDB", icon: Braces, tone: "amber", purpose: "Fast SQL over data files.", first: "select version();", explain: "explain", create: createTable("integer primary key", "timestamp not null default current_timestamp") },
};

export const DATA_FILES_ICON = FileSpreadsheet;

/** PostgreSQL spells its types out in full; everyone writes the short names. */
export const shortType = (type: string) =>
  type
    .replace(/^character varying/, "varchar")
    .replace(/^character\b/, "char")
    .replace(/^(timestamp|time)(\(\d\))? without time zone/, "$1$2")
    .replace(/^(timestamp|time)(\(\d\))? with time zone/, "$1tz$2")
    .replace(/^double precision/, "double");
