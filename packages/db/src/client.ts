import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import * as schema from "./schema/index.js";
import { Vault } from "./vault.js";

export type Db = PostgresJsDatabase<typeof schema>;

export interface DbHandle {
  db: Db;
  /** Raw postgres.js client, for LISTEN/NOTIFY and advisory locks. */
  sql: postgres.Sql;
  /** Seals what's written to the sealed columns, and opens what's read from them (vault.ts). */
  vault: Vault;
  close(): Promise<void>;
}

/** `dataKey` is the environment's DATA_KEY unless given: a script that didn't think of it shouldn't write code unsealed. */
export function createDb(url: string, options: { max?: number; dataKey?: string } = {}): DbHandle {
  const vault = new Vault(options.dataKey ?? process.env.DATA_KEY);
  const sql = postgres(url, { max: options.max ?? 10, onnotice: () => {} });
  const db = drizzle(sql, { schema, casing: "snake_case" });
  return { db, sql, vault, close: () => sql.end({ timeout: 5 }) };
}
