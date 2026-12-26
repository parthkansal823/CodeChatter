/** The queries you ran on each database, newest first, kept in this browser. */

export type PastQuery = { text: string; at: number; ms: number; failed: boolean };

const KEEP = 50;
/** A query longer than this isn't worth keeping: it was a file. */
const LONGEST = 20_000;
const keyOf = (roomId: string, database: string) => `cc:queries:${roomId}:${database}`;

export function pastQueries(roomId: string, database: string): PastQuery[] {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(keyOf(roomId, database)) ?? "[]");
    return Array.isArray(kept) ? kept.filter((q): q is PastQuery => typeof q === "object" && q !== null && typeof (q as PastQuery).text === "string") : [];
  } catch {
    return [];
  }
}

/** The list with one more: a query run again moves to the top instead of being there twice. */
export function withQuery(list: PastQuery[], query: PastQuery): PastQuery[] {
  if (query.text.length > LONGEST) return list;
  return [query, ...list.filter((q) => q.text !== query.text)].slice(0, KEEP);
}

export function rememberQuery(roomId: string, database: string, query: PastQuery): PastQuery[] {
  const list = withQuery(pastQueries(roomId, database), query);
  try {
    localStorage.setItem(keyOf(roomId, database), JSON.stringify(list));
  } catch {
    // Private browsing, or no room left: the list lasts as long as the page.
  }
  return list;
}

export function forgetQueries(roomId: string, database: string): void {
  try {
    localStorage.removeItem(keyOf(roomId, database));
  } catch {
    // Nothing was kept then.
  }
}
