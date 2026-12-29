/** The pages you've opened lately in this browser, newest first: for the search's list before anything's typed. */
const KEPT = 12;

/** `id` was opened, from `left` (which may not have been opened by hand: the tool shows a page by itself at first). */
export const withRecent = (recent: readonly string[], id: string, left: string | null): string[] => [...new Set([id, ...(left ? [left] : []), ...recent])].slice(0, KEPT);
