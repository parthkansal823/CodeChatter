/** A message sent over a document's connection, beside its edits: what it says it is, and its sender's own id for it. */
export type BrowserMessage = { type: unknown; request: string; message: unknown };

/**
 * Reads one, or gives null for what isn't an object. Anyone who can see the room can send these with a program of their own, and nothing waits for the
 * hook that answers them: an error thrown there ends the server, for every room. So the id is only taken when it's text.
 */
export function readBrowserMessage(payload: string): BrowserMessage | null {
  let message: unknown;
  try {
    message = JSON.parse(payload);
  } catch {
    return null;
  }
  if (!message || typeof message !== "object") return null;
  const { type, request } = message as Record<string, unknown>;
  return { type, request: typeof request === "string" ? request.slice(0, 64) : "", message };
}
