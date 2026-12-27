import { type LineStoryMessage, type LineStoryMoment, LINE_STORY_LIMITS } from "@codechatter/contracts";
import * as Y from "yjs";

/** A saved edit of a document (a doc_updates row). */
export type SavedUpdate = { seq: number; at: number; userId: string | null; origin: string; update: Uint8Array };

type Writer = { kind: LineStoryMoment["kind"]; userId: string | null };
/** Characters one client made one after another, by the same writer. `end` is the first one after them. */
type Run = Writer & { start: number; end: number; from: number; to: number; seq: number };
type Piece = { range: number; from: number; length: number; client: number; clock: number; run: Run };

/** Saved edits this close together are one piece of typing. */
const TYPING_MS = 1500;
/** A pause this long ends a moment. */
const MOMENT_MS = 10 * 60_000;

/**
 * Who made each character of a document, from its saved edits. Kept small: a run of typing is one
 * entry, however many edits it was saved in. Adding an edit again changes nothing.
 */
export class Authorship {
  private readonly logged = new Map<number, Run[]>();
  /** What collab saved a second time in case the first was lost (":store"): used only where it was. */
  private readonly again = new Map<number, Run[]>();
  lastSeq = 0;
  lastAt = 0;

  add(row: SavedUpdate): void {
    const second = row.origin.endsWith(":store");
    const kind = second ? "unknown" : row.origin.endsWith(":seed") ? "start" : row.userId ? "person" : "program";
    const lists = second ? this.again : this.logged;
    for (const struct of Y.decodeUpdate(row.update).structs) {
      if (struct instanceof Y.Skip) continue;
      const { client, clock } = struct.id;
      let runs = lists.get(client);
      if (!runs) lists.set(client, (runs = []));
      insert(runs, { kind, userId: second ? null : row.userId, start: clock, end: clock + struct.length, from: row.at, to: row.at, seq: row.seq });
    }
    this.lastSeq = Math.max(this.lastSeq, row.seq);
    this.lastAt = Math.max(this.lastAt, row.at);
  }

  /** Who made these characters. `missing`: some are in no saved edit (yet: they're saved a moment after they're made). */
  find(ranges: ReadonlyArray<readonly [client: number, clock: number, length: number]>): { pieces: Piece[]; missing: boolean } {
    const pieces: Piece[] = [];
    let missing = false;
    ranges.forEach(([client, clock, length], range) => {
      const take = (runs: Run[], start: number, end: number, orElse: (start: number, end: number) => void) => {
        let at = start;
        for (let i = firstEndingAfter(runs, start); at < end; i++) {
          const run = runs[i];
          if (!run || run.start >= end) return orElse(at, end);
          if (run.start > at) orElse(at, run.start);
          const from = Math.max(at, run.start);
          at = Math.min(end, run.end);
          pieces.push({ range, from: from - clock, length: at - from, client, clock: from, run });
        }
      };
      take(this.logged.get(client) ?? [], clock, clock + length, (start, end) =>
        take(this.again.get(client) ?? [], start, end, () => {
          missing = true;
        }),
      );
    });
    return { pieces, missing };
  }
}

/** The index of the first run that ends after `clock`. */
function firstEndingAfter(runs: Run[], clock: number): number {
  let low = 0;
  let high = runs.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (runs[middle]!.end > clock) high = middle;
    else low = middle + 1;
  }
  return low;
}

/** Put in what of `next` no run has yet, joining it to the one before when that's the same piece of typing. */
function insert(runs: Run[], next: Run): void {
  let i = firstEndingAfter(runs, next.start);
  let start = next.start;
  while (start < next.end) {
    const after = runs[i];
    if (after && after.start <= start) {
      start = after.end;
      i++;
      continue;
    }
    const end = after ? Math.min(next.end, after.start) : next.end;
    const before = runs[i - 1];
    const gap = before ? next.from - before.to : 0;
    if (before && before.end === start && before.kind === next.kind && before.userId === next.userId && gap >= 0 && gap <= TYPING_MS) {
      before.end = end;
      before.to = next.to;
    } else {
      runs.splice(i, 0, { ...next, start, end });
      i++;
    }
    start = end;
  }
}

/** Characters an AI wrote, and who accepted them (null: their account is gone). */
export type AiMark = { userId: string | null; client: number; clock: number; length: number };

/** The piece cut where an AI's writing starts and ends. A mark counts only for the one who made it, on what they wrote. */
function cutByAi(piece: Piece, marks: AiMark[]): Array<Piece & { withAi: boolean }> {
  const end = piece.clock + piece.length;
  const theirs = marks.filter(
    (mark) => piece.run.kind === "person" && mark.client === piece.client && mark.clock < end && mark.clock + mark.length > piece.clock && (!mark.userId || mark.userId === piece.run.userId),
  );
  const cuts = [...new Set([piece.clock, end, ...theirs.flatMap((mark) => [mark.clock, mark.clock + mark.length])])].filter((at) => at >= piece.clock && at <= end).sort((a, b) => a - b);
  return cuts.slice(0, -1).map((clock, index) => ({
    ...piece,
    clock,
    from: piece.from + clock - piece.clock,
    length: cuts[index + 1]! - clock,
    withAi: theirs.some((mark) => mark.clock <= clock && mark.clock + mark.length > clock),
  }));
}

export type Moment = Writer & Pick<LineStoryMoment, "from" | "to" | "withAi" | "wrote"> & { seq: number };

/** The pieces as a story: each writer's turn at these characters, oldest first. A long story keeps its first moment and the latest ones. */
export function momentsOf(pieces: Piece[], aiMarks: AiMark[]): { moments: Moment[]; omitted: number } {
  const moments: Moment[] = [];
  const inTurn = pieces.flatMap((piece) => cutByAi(piece, aiMarks)).sort((a, b) => a.run.from - b.run.from || a.run.seq - b.run.seq || a.client - b.client || a.clock - b.clock);
  for (const { range, from, length, run, withAi } of inTurn) {
    const last = moments.at(-1);
    if (last && last.kind === run.kind && last.userId === run.userId && last.withAi === withAi && run.from - last.to <= MOMENT_MS) {
      last.to = Math.max(last.to, run.to);
      last.seq = Math.min(last.seq, run.seq);
      last.wrote.push([range, from, length]);
    } else moments.push({ kind: run.kind, userId: run.userId, from: run.from, to: run.to, seq: run.seq, withAi, wrote: [[range, from, length]] });
  }
  for (const moment of moments) moment.wrote = joined(moment.wrote);
  const omitted = Math.max(0, moments.length - LINE_STORY_LIMITS.moments);
  if (omitted) moments.splice(1, omitted);
  return { moments, omitted };
}

function joined(wrote: Moment["wrote"]): Moment["wrote"] {
  const out: Moment["wrote"] = [];
  for (const piece of wrote.sort((a, b) => a[0] - b[0] || a[1] - b[1])) {
    const last = out.at(-1);
    if (last && last[0] === piece[0] && last[1] + last[2] === piece[1]) last[2] += piece[2];
    else out.push(piece);
  }
  return out;
}

const MINUTE = 60_000;
/** Chat from this long before a moment to this long after it is looked at; `days` before it, only if it names these lines. */
export const CHAT_AROUND = { before: 30 * MINUTE, after: 10 * MINUTE, days: 7 } as const;
const CLOSE = { before: 10 * MINUTE, after: 2 * MINUTE };
const KEEP = { near: 4, earlier: 2 };

/** Whether a message names one of the words, as a whole word. */
export function namesOneOf(text: string, words: string[]): boolean {
  const said = text.toLowerCase();
  return words.some((word) => {
    const looked = word.toLowerCase();
    for (let at = said.indexOf(looked); at !== -1; at = said.indexOf(looked, at + 1)) {
      if (!isWordCharacter(said[at - 1]) && !isWordCharacter(said[at + looked.length])) return true;
    }
    return false;
  });
}
const isWordCharacter = (character: string | undefined) => character !== undefined && /[\p{L}\p{N}_]/u.test(character);

/** The messages worth showing beside a moment: those that name its lines first, then the ones closest to it. */
export function chatAround(messages: Array<Omit<LineStoryMessage, "about">>, moment: { from: number; to: number }, words: string[]): LineStoryMessage[] {
  const away = (at: number) => (at < moment.from ? moment.from - at : at > moment.to ? at - moment.to : 0);
  const about = (one: { text: string }) => namesOneOf(one.text, words);
  const all = [...new Map(messages.map((one) => [one.id, { ...one, about: about(one) }])).values()];
  const near = all
    .filter((one) => one.at >= moment.from - (one.about ? CHAT_AROUND.before : CLOSE.before) && one.at <= moment.to + (one.about ? CHAT_AROUND.after : CLOSE.after))
    .sort((a, b) => Number(b.about) - Number(a.about) || away(a.at) - away(b.at))
    .slice(0, KEEP.near);
  const earlier = all
    .filter((one) => one.about && one.at < moment.from - CHAT_AROUND.before)
    .sort((a, b) => b.at - a.at)
    .slice(0, KEEP.earlier);
  return [...earlier, ...near].sort((a, b) => a.at - b.at);
}

/** Each message once in a story: beside the moment it was said closest to, the earlier one when it's as close to two. */
export function chatOnce(moments: Array<{ from: number; to: number; chat: LineStoryMessage[] }>): LineStoryMessage[][] {
  const closest = new Map<string, { index: number; away: number }>();
  moments.forEach((moment, index) => {
    for (const { id, at } of moment.chat) {
      const away = at < moment.from ? moment.from - at : at > moment.to ? at - moment.to : 0;
      if (away < (closest.get(id)?.away ?? Infinity)) closest.set(id, { index, away });
    }
  });
  return moments.map((moment, index) => moment.chat.filter((one) => closest.get(one.id)?.index === index));
}
