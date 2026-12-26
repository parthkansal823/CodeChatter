/** Asking the AI for a query in your own words: what's sent (the tables' and columns' names and types, never a row), and the query read out of its answer. A person runs it. */
import { AI_LIMITS, type AiChatInput, type DatabaseSchema, type TableSchema } from "@codechatter/contracts";

import { writtenTable } from "./complete";
import { type Engine, shortType } from "./engines";
import { changesEveryRow } from "./sql-text";

const COLUMNS = 60;

/** One table a line: `orders(id integer key, customer_id integer -> customers.id, total numeric)`. */
export function schemaText(engine: Engine, schema: DatabaseSchema, dataFiles: boolean): string {
  const line = (table: TableSchema) => {
    const columns = table.columns.slice(0, COLUMNS).map((c) => `${c.name} ${shortType(c.type)}${c.key ? " key" : ""}${c.references ? ` -> ${c.references.table}.${c.references.column}` : ""}`);
    if (table.columns.length > COLUMNS) columns.push(`${table.columns.length - COLUMNS} more`);
    const kind = table.detail === "view" ? " view" : engine === "redis" ? ` ${table.detail}` : dataFiles ? " file" : "";
    return `${writtenTable(engine, table, dataFiles)}${columns.length > 0 ? `(${columns.join(", ")})` : ""}${kind}`;
  };
  let text = "";
  for (const table of schema.tables) {
    const next = `${line(table)}\n`;
    if (text.length + next.length > AI_LIMITS.schemaChars - 40) return `${text}and more tables not listed`;
    text += next;
  }
  return text.trimEnd() || "no tables yet";
}

export function queryRequest(wish: string, engine: { id: Engine; name: string }, schema: DatabaseSchema, dataFiles: boolean, now: { query: string; error: string | null }): Pick<AiChatInput, "mode" | "messages" | "context"> {
  return {
    mode: "query",
    messages: [{ role: "user", content: wish }],
    context: {
      runOutput: false,
      database: {
        engine: engine.name,
        schema: schemaText(engine.id, schema, dataFiles),
        ...(now.query.trim() && now.query.length <= AI_LIMITS.queryChars && { query: now.query }),
        ...(now.error && { error: now.error.slice(0, AI_LIMITS.queryErrorChars) }),
      },
    },
  };
}

export type Suggested = { query: string; why: string };

/** Null when the answer has no query that can be used; `why` alone is the model saying it can't. */
export function queryFrom(answer: string): Suggested | { query: null; why: string } | null {
  const from = answer.indexOf("{");
  const to = answer.lastIndexOf("}");
  if (from < 0 || to < from) return null;
  try {
    const said = JSON.parse(answer.slice(from, to + 1)) as Record<string, unknown>;
    const why = typeof said.why === "string" ? said.why.replace(/\s+/g, " ").trim().slice(0, 500) : "";
    const query = typeof said.query === "string" ? said.query.trim() : "";
    if (!query) return why ? { query: null, why } : null;
    // An invisible character can make a query read as another.
    if (query.length > AI_LIMITS.queryChars || /[\p{Cf}\p{Co}\p{Zl}\p{Zp}]|[^\P{Cc}\n\r\t]/u.test(query)) return null;
    return { query, why };
  } catch {
    return null;
  }
}

/** What a query would change, looked for here whatever the model says about it. */
export function changesData(query: string): string | null {
  const every = changesEveryRow(query);
  if (every) return `This would ${every.does} every row of ${every.table}.`;
  const code = query.replace(/--[^\n]*|\/\*[\s\S]*?\*\//g, " ").replace(/'(?:[^']|'')*'/g, "''");
  if (/\b(?:drop|truncate)\b|\bflush(?:all|db)\b|\.drop(?:Database)?\(/i.test(code)) return "This deletes a table or more, with everything in it.";
  if (/\b(?:insert|update|delete|alter|create|replace|merge)\s|\.(?:insert|update|delete|replace|bulkWrite|rename|create)\w*\(|^\s*(?:set|del|hset|hdel|lpush|rpush|lpop|rpop|sadd|srem|zadd|zrem|expire|incr|decr|rename)\b/im.test(code)) return "This changes the database.";
  return null;
}
