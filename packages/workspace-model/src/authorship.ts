import type * as Y from "yjs";

/** Some characters of a file by who made them: a Yjs client, from which of its characters, how many. */
export type WrittenRange = [client: number, clock: number, length: number];

/**
 * The characters of a file's text between two offsets, by their Yjs ids, in the text's order.
 * Every character keeps its id for good, wherever the text around it goes, so the room's saved
 * edits can say who wrote each one ("Why is this code here?").
 */
export function writtenRanges(text: Y.Text, from: number, to: number): WrittenRange[] {
  const out: WrittenRange[] = [];
  if (to <= from) return out;
  let at = 0;
  for (let item = text._start; item && at < to; item = item.right) {
    if (item.deleted || !item.countable) continue;
    const start = at;
    at += item.length;
    if (at <= from) continue;
    const skipped = Math.max(0, from - start);
    const length = Math.min(at, to) - start - skipped;
    const { client, clock } = item.id;
    const last = out.at(-1);
    if (last && last[0] === client && last[1] + last[2] === clock + skipped) last[2] += length;
    else out.push([client, clock + skipped, length]);
  }
  return out;
}
