/** What went wrong with a page, as each needs something else from the person looking at it. */
export type PageErrorKind = "stale" | "unreachable" | "busy" | "broken";

/** The digest of an error for the API not answering (lib/server-api.ts). A digest is all of an error that production lets the browser see. */
export const API_UNREACHABLE = "API_UNREACHABLE";
/** And for the API saying this person has asked for too much in the last minute (429). */
export const API_BUSY = "API_BUSY";

export function pageErrorKind(error: unknown): PageErrorKind {
  if (digestOf(error) === API_UNREACHABLE) return "unreachable";
  if (digestOf(error) === API_BUSY || (error instanceof Error && "status" in error && error.status === 429)) return "busy";
  const text = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  // The app was updated while this tab was open, so a piece of it that wasn't loaded yet is gone from the server.
  if (/ChunkLoadError|Loading (CSS )?chunk|Failed to load chunk|dynamically imported module|Importing a module script failed|older or newer deployment/i.test(text)) return "stale";
  if (/Failed to fetch|fetch failed|NetworkError|Load failed/i.test(text)) return "unreachable";
  return "broken";
}

const digestOf = (error: unknown): string | null => (error instanceof Error && "digest" in error && typeof error.digest === "string" && error.digest ? error.digest : null);

/** Next's reference for an error on the server, which its log has too (instrumentation.ts). */
export function errorReference(error: unknown): string | null {
  const digest = digestOf(error);
  return digest === API_UNREACHABLE || digest === API_BUSY ? null : digest;
}
