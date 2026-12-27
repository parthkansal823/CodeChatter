/**
 * Which file of the room an editor's model is: its path in the explorer, or null when it isn't one of the room's
 * (a diff, a review, a query). Monaco's `Uri.path` is decoded already, so decoding it again breaks names with a %.
 */
const WORKSPACE = "/workspace/";

export const roomPath = (uri: { scheme: string; path: string }): string | null =>
  uri.scheme === "file" && uri.path.startsWith(WORKSPACE) ? uri.path.slice(WORKSPACE.length) : null;

/** The address of a file of the room, for Monaco: the other way round. */
export const roomUri = (path: string): string => `file://${WORKSPACE}${path.split("/").map(encodeURIComponent).join("/")}`;
