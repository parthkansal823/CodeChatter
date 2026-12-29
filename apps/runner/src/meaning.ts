/**
 * Finding PostgreSQL rows by meaning: the server's embedding model turns a text column into numbers, kept in a column beside it (pgvector's `vector`),
 * and rows whose numbers are nearest to what someone asks come first. It's plain pgvector, so the room's code can use the same column.
 *
 * The column's comment says which text and model it came from, as numbers from two models can't be compared. A trigger empties a row's numbers when its
 * text changes, so an old meaning is never found: the row waits to be done again.
 */
import { signServiceToken } from "@codechatter/auth/service-token";
import { meaningColumn, PREVIEW_ROWS, type MeaningInput, type MeaningProgress, type NearestInput, type NearestResult, type QueryResultSet } from "@codechatter/contracts";

import { onePage, type Databases as RoomDatabases } from "./databases.js";
import type { Env } from "./env.js";
import { quoteName, quoteValue, selectRows, tableName } from "./table-sql.js";

/** Something to tell the person, in these words. `wait`: it's only that the room has used its AI requests, for this many seconds more. */
export class MeaningError extends Error {
  constructor(
    message: string,
    readonly wait?: number,
  ) {
    super(message);
  }
}

/** One round's texts: at most so many rows, and so many characters before the last one, so a model on a plain computer answers in time. */
export const ROUND = { rows: 200, chars: 100_000 };
/** An embedding model reads about this much; the rest of a longer text isn't looked at. */
const MOST_CHARS = 8_000;
const MAKING_MS = 120_000;

type Embed = (model: string, texts: string[]) => Promise<number[][]>;
type Databases = Pick<RoomDatabases, "ask" | "query" | "load">;
type Table = Pick<NearestInput, "name" | "schema">;

const name = (text: string) => quoteName("postgres", text);
const value = (text: string) => quoteValue("postgres", text);
const vector = (numbers: number[]) => `[${numbers.map((number) => Number(number.toPrecision(7))).join(",")}]`;

const comment = (column: string, model: string) => `Meaning of "${column}", by ${model}. Kept by CodeChatter.`;
/** What a column's comment says it was made from, if it was made here. */
export function madeFrom(said: string): { column: string; model: string } | null {
  // Anyone may have written a comment, of any length. Ours are two short names in a sentence.
  if (said.length > 1000) return null;
  const [, column, model] = /^Meaning of "(.+)", by (.+)\. Kept by CodeChatter\.$/s.exec(said) ?? [];
  return column && model ? { column, model } : null;
}

/** Nomic's models are trained with these before what's stored and what's asked. */
const stored = (model: string, text: string) => (model.startsWith("nomic") ? `search_document: ${text}` : text);
const asked = (model: string, text: string) => (model.startsWith("nomic") ? `search_query: ${text}` : text);

/** A room's texts as numbers, through the AI gateway like its own code: the same limits, and secrets are hidden. */
export function embedder(env: Pick<Env, "API_INTERNAL_URL" | "SERVICE_SECRET">, roomId: string): Embed {
  return async (model, input) => {
    let answer: Response;
    try {
      answer = await fetch(`${env.API_INTERNAL_URL}/api/internal/ai-gateway/v1/embeddings`, {
        method: "POST",
        headers: { authorization: `Bearer ${signServiceToken(env.SERVICE_SECRET, { aud: "api", sub: roomId }, 120)}`, "content-type": "application/json" },
        body: JSON.stringify({ model, input }),
        signal: AbortSignal.timeout(MAKING_MS),
      });
    } catch {
      throw new MeaningError("The model that reads the text didn't answer in time. Try again.");
    }
    const said = (await answer.json().catch(() => ({}))) as { data?: Array<{ index?: number; embedding?: unknown }>; error?: { message?: string } };
    if (!answer.ok) throw new MeaningError(said.error?.message ?? "The model that reads the text couldn't be reached.", answer.status === 429 ? Number(answer.headers.get("retry-after")) || 30 : undefined);
    const made = (said.data ?? []).toSorted((a, b) => (a.index ?? 0) - (b.index ?? 0)).map(({ embedding }) => embedding);
    if (made.length !== input.length || !made.every((one): one is number[] => Array.isArray(one) && one.length > 0 && one.every((number) => Number.isFinite(number)))) {
      throw new MeaningError(`"${model}" didn't answer with numbers for each text. Is it a model for embeddings?`);
    }
    return made;
  };
}

type Column = { name: string; type: string; comment: string };

const columnsQuery = (table: Table, names: string[]) =>
  `select a.attname, format_type(a.atttypid, a.atttypmod), coalesce(col_description(a.attrelid, a.attnum), '') from pg_attribute a where a.attrelid = to_regclass(${value(tableName("postgres", table))}) and a.attnum > 0 and not a.attisdropped and a.attname in (${names.map(value).join(", ")})`;

const rowsOf = (sets: QueryResultSet[]) => sets.flatMap((set) => (set.type === "rows" ? set.rows : []));

async function columnsOf(databases: Databases, roomId: string, table: Table, names: string[]): Promise<Map<string, Column>> {
  const rows = rowsOf(await tell(databases.ask(roomId, "postgres", columnsQuery(table, names))));
  return new Map(rows.map(([column, type, said]) => [column!, { name: column!, type: type!, comment: said ?? "" }]));
}

/** PostgreSQL's own words when it refuses, but for the one a person can do something about. */
async function tell<T>(answer: Promise<T>): Promise<T> {
  return answer.catch((error: unknown) => {
    throw new MeaningError(reason(error instanceof Error ? error.message : String(error)));
  });
}
const reason = (error: string) =>
  /extension "vector" is not available|could not access file "\$libdir\/vector"/.test(error)
    ? "This PostgreSQL started before it could search by meaning. Stop it and start it again: its data stays."
    : error;

/**
 * A page of rows, the nearest first, each with how close it is: 1 is the same meaning, 0 has nothing to do with it. The `+ 0` keeps PostgreSQL from an
 * index on the column, which looks at about 40 rows: pages would end early, and a filter lose rows. Reading them all is quick enough for a room's.
 */
export function nearestRows(table: Table, column: Column, numbers: number[], view: Pick<NearestInput, "filters" | "offset">, limit: number): string {
  const kind = column.type.startsWith("halfvec") ? "halfvec" : "vector";
  const distance = `${name(column.name)} <=> (select meaning from asked)`;
  // Its filters and page as anywhere else, then the order and the rows that have a meaning.
  const plain = selectRows("postgres", tableName("postgres", table), { filters: view.filters }).replace(/^select \*/, `select round((1 - (${distance}))::numeric, 3) as closeness, *`);
  const has = `${name(column.name)} is not null`;
  return [`with asked as (select ${value(vector(numbers))}::${kind} as meaning)`, plain, `${view.filters?.length ? "and" : "where"} ${has}`, `order by (${distance}) + 0`, `limit ${limit}`, view.offset ? `offset ${view.offset}` : ""].filter(Boolean).join(" ");
}

export async function nearest(databases: Databases, embed: Embed, roomId: string, input: NearestInput, model: string): Promise<NearestResult> {
  const column = (await columnsOf(databases, roomId, input, [input.near.column])).get(input.near.column);
  const size = /^(?:half)?vec(?:tor)?(?:\((\d+)\))?$/.exec(column?.type ?? "");
  if (!column || !size) throw new MeaningError("That column isn't there any more.");
  const from = madeFrom(column.comment);
  if (from && from.model !== model) throw new MeaningError(`These rows were read with ${from.model}, and this server now uses ${model}. Make them searchable again.`);
  const [numbers] = await embed(model, [asked(model, input.near.text)]);
  if (size[1] && Number(size[1]) !== numbers!.length) throw new MeaningError(`${column.name} holds ${size[1]} numbers for each row, and this server's model (${model}) makes ${numbers!.length}. They have to be from the same model.`);
  const page = (limit: number) => nearestRows(input, column, numbers!, input, limit);
  const answer = onePage(await databases.query(roomId, "postgres", page(PREVIEW_ROWS + 1)));
  // The rows are what was asked for: a text column renamed since only leaves this unsaid.
  const waiting = from ? await count(databases, roomId, waitingQuery(input, from.column, column.name)).catch(() => 0) : 0;
  return { ...answer, error: answer.error && reason(answer.error), query: page(PREVIEW_ROWS), waiting };
}

const waits = (column: string, into: string) => `${name(into)} is null and ${name(column)} is not null and ${name(column)}::text <> ''`;
const waitingQuery = (table: Table, column: string, into: string) => `select count(*) from ${tableName("postgres", table)} where ${waits(column, into)}`;

const count = async (databases: Databases, roomId: string, query: string) => Number(rowsOf(await tell(databases.ask(roomId, "postgres", query)))[0]?.[0] ?? 0);

/** The next rows to read, up to a round's worth. */
export function nextRows(table: Table, column: string, into: string): string {
  const next = `select ctid::text as at, md5(${name(column)}::text) as was, left(${name(column)}::text, ${MOST_CHARS}) as said from ${tableName("postgres", table)} where ${waits(column, into)} limit ${ROUND.rows}`;
  return `select at, was, said from (select *, sum(length(said)) over (rows unbounded preceding) - length(said) as before from (${next}) as next) as sized where before < ${ROUND.chars}`;
}

/** The column for the numbers, and what empties a row's when its text changes, unless the change brings numbers of its own. */
export function addColumn(table: Table, column: string, into: string, size: number, model: string, again: boolean): string {
  const on = tableName("postgres", table);
  return [
    "create extension if not exists vector",
    ...(again ? [`alter table ${on} drop column if exists ${name(into)}`] : []),
    `alter table ${on} add column ${name(into)} vector(${size})`,
    `comment on column ${on}.${name(into)} is ${value(comment(column, model))}`,
    `create or replace function codechatter_meaning_changed() returns trigger language plpgsql as $$ begin if to_jsonb(old) -> tg_argv[0] is not distinct from to_jsonb(new) -> tg_argv[0] then new := jsonb_populate_record(new, jsonb_build_object(tg_argv[0], null)); end if; return new; end $$`,
    `create or replace trigger ${name(into)} before update of ${name(column)} on ${on} for each row when (old.${name(column)} is distinct from new.${name(column)}) execute function codechatter_meaning_changed(${value(into)})`,
  ].join(";\n");
}

/** The numbers put in, for rows whose text is still what was read. */
export function putIn(table: Table, column: string, into: string, rows: Array<{ id: string; was: string; numbers: number[] }>): string {
  const values = rows.map(({ id, was, numbers }) => `(${value(id)}::tid, ${value(was)}, ${value(vector(numbers))}::vector)`);
  return `update ${tableName("postgres", table)} as t set ${name(into)} = made.numbers from (values\n${values.join(",\n")}\n) as made(id, was, numbers) where t.ctid = made.id and md5(t.${name(column)}::text) = made.was;\n`;
}

/** One round of making a table searchable: its column if it hasn't one, then the next rows. Asked again until none are left, so it can be stopped at any point. */
export async function makeSearchable(databases: Databases, embed: Embed, roomId: string, input: MeaningInput, model: string): Promise<MeaningProgress> {
  try {
    return await oneRound(databases, embed, roomId, input, model);
  } catch (error) {
    if (error instanceof MeaningError && error.wait) return { column: meaningColumn(input.column), done: 0, left: null, wait: error.wait };
    throw error;
  }
}

async function oneRound(databases: Databases, embed: Embed, roomId: string, input: MeaningInput, model: string): Promise<MeaningProgress> {
  const into = meaningColumn(input.column);
  const columns = await columnsOf(databases, roomId, input, [input.column, into]);
  if (!columns.has(input.column)) throw new MeaningError("That column isn't there any more.");
  const from = madeFrom(columns.get(into)?.comment ?? "");
  if (columns.has(into) && !from) throw new MeaningError(`This table has a column called ${into} already, which wasn't made here. Rename it first.`);
  if (from && from.model !== model && !input.again) throw new MeaningError(`These rows were read with ${from.model}, and this server now uses ${model}. Make them searchable again.`);

  if (!from || input.again) {
    const [sample] = await embed(model, [stored(model, "Is this thing on?")]);
    await tell(databases.ask(roomId, "postgres", addColumn(input, input.column, into, sample!.length, model, Boolean(input.again))));
  }
  const rows = rowsOf(await tell(databases.ask(roomId, "postgres", nextRows(input, input.column, into)))) as Array<[string, string, string]>;
  if (rows.length > 0) {
    const numbers = await embed(model, rows.map(([, , text]) => stored(model, text)));
    const sql = putIn(input, input.column, into, rows.map(([id, was], index) => ({ id, was, numbers: numbers[index]! })));
    const { error } = await databases.load(roomId, "postgres", (async function* () { yield sql; })(), Buffer.byteLength(sql));
    if (error) throw new MeaningError(reason(error));
  }
  return { column: into, done: rows.length, left: await count(databases, roomId, waitingQuery(input, input.column, into)) };
}
