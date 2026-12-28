/** Finding a PostgreSQL table's rows by meaning: which of its columns can be searched or made ready, and the rounds that read a text column. */
import { meaningColumn, type MeaningInput, type MeaningProgress, type TableColumn } from "@codechatter/contracts";

type Column = Pick<TableColumn, "name" | "type">;

/** Numbers that say what something means: pgvector's columns, ours or the room's own code's. */
export const isVector = (column: Pick<Column, "type"> | undefined) => /^(half)?vec(tor)?\b/.test(column?.type ?? "");
const isText = ({ type }: Column) => /^(text|character|citext|jsonb?\b)/.test(type) && !type.endsWith("[]");
export const vectorColumns = <C extends Column>(columns: readonly C[]) => columns.filter(isVector);
/** The text a column's numbers were made from, if it was here. */
export const textBehind = <C extends Column>(columns: readonly C[], vector: string) => columns.find((column) => isText(column) && meaningColumn(column.name) === vector);
/** Text that isn't searchable yet. */
export const unreadColumns = <C extends Column>(columns: readonly C[]) => columns.filter((column) => isText(column) && !columns.some(({ name }) => name === meaningColumn(column.name)));
/** Where most of a table's words are likely to be: a column named for it, or the last of its text. */
export const likelyText = (columns: readonly Column[]) => (columns.find(({ name }) => /body|content|description|text|message|review|comment|notes?|summary|title/i.test(name)) ?? columns.at(-1))?.name ?? "";

/** A vector in a grid: how it starts, and how long it is. */
export function shortVector(value: string): { start: string; size: number } {
  const numbers = value.replace(/^\[|\]$/g, "").split(",");
  return { start: `[${numbers.slice(0, 2).map((number) => Number(number).toFixed(2)).join(", ")}${numbers.length > 2 ? ", …" : ""}]`, size: numbers.length };
}

export type Reading = { column: string; done: number; /** Null until the first round has counted them. */ total: number | null; /** The room has used its AI requests: when it goes on. */ until: number | null };
export type Round = (input: Pick<MeaningInput, "column" | "again">, signal: AbortSignal) => Promise<MeaningProgress>;

/** Asks for rounds until none are left. `on` hears of each; it ends early when `signal` does, or by throwing what went wrong. */
export async function readAll(round: Round, column: string, again: boolean, signal: AbortSignal, on: (now: Reading) => void, pause: (ms: number) => Promise<void>): Promise<number> {
  let now: Reading = { column, done: 0, total: null, until: null };
  let over = again;
  on(now);
  for (;;) {
    const { done, left, wait } = await round({ column, ...(over && { again: true }) }, signal);
    if (signal.aborted) return now.done;
    if (wait) {
      on((now = { ...now, until: Date.now() + wait * 1_000 }));
      await pause(wait * 1_000);
      if (signal.aborted) return now.done;
      on((now = { ...now, until: null }));
      continue;
    }
    over = false;
    on((now = { column, done: now.done + done, total: now.done + done + (left ?? 0), until: null }));
    if (!left) return now.done;
    // Rows are left and none could be written: they change faster than they're read.
    if (done === 0) throw new Error("The rows keep changing while they're read. Try again when it's quieter.");
  }
}
