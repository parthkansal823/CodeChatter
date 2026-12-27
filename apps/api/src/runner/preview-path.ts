/**
 * The runner's address for a path on a room's dev server. Whoever asks for the path may only look at the room, and next to a room's preview
 * on the runner are its terminals, its runs and its deletion, so a path that would climb out of the preview gives null.
 *
 * It's judged by where it ends up, read by the same URL parser as the runner's: "..", "%2e%2e", "..\" and whatever else that parser takes
 * for a step up are then one case, not a list of spellings to keep.
 */
export function previewPath(roomId: string, port: number, path: string): string | null {
  const preview = `/rooms/${roomId}/preview/${port}/`;
  const whole = preview + path.replace(/^\//, "");
  return new URL(whole, "http://runner").pathname.startsWith(preview) ? whole : null;
}
