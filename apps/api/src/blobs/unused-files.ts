/**
 * Which of a room's stored files nothing names any more, and letting them go. A file is named by its bytes' hash, in the file tree, a page, a checkpoint or
 * anything else that's saved, so what's looked for is the hash itself, anywhere in what the room has saved: something new that names files is covered too.
 * One that nothing has named for `keepMs` goes. Until then, undoing what took it away finds it.
 */
import type { RoomFiles } from "./room-files.js";
import type { UnusedMarks } from "./unused-marks.js";

const HASH = 64;
const HASHES = /[0-9a-f]{64,}/g;

/** Takes out of `unseen` every hash that's written in these bytes. In a saved document, one text can follow another with nothing between them. */
export function seeHashes(bytes: Uint8Array, unseen: Set<string>): void {
  if (unseen.size === 0) return;
  const text = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("latin1");
  for (const [run] of text.matchAll(HASHES)) for (let at = 0; at + HASH <= run.length; at += 1) unseen.delete(run.slice(at, at + HASH));
}

export type UnusedFilesOf = {
  files: Pick<RoomFiles, "hashesOf" | "deleteFile">;
  marks: Pick<UnusedMarks, "of" | "set" | "clear" | "claim" | "release">;
  /** Those of the hashes that nothing the room has saved names. Throws when something can't be read: then nobody knows. */
  unnamed: (roomId: string, hashes: readonly string[]) => Promise<Set<string>>;
};

/** Goes over one room. Returns the hashes of the files that went. */
export async function letGoOfUnused(roomId: string, { files, marks, unnamed }: UnusedFilesOf, keepMs: number, now = Date.now()): Promise<string[]> {
  const [stored, marked] = await Promise.all([files.hashesOf(roomId), marks.of(roomId)]);
  if (stored.length === 0 && marked.size === 0) return [];
  const unused = stored.length ? await unnamed(roomId, stored) : new Set<string>();
  // Named again, or gone.
  await marks.clear(roomId, [...marked.keys()].filter((hash) => !unused.has(hash)));
  await marks.set(roomId, [...unused].filter((hash) => !marked.has(hash)), now);
  const due = [...unused].filter((hash) => (marked.get(hash) ?? now) <= now - keepMs);
  if (due.length === 0) return [];

  const gone: string[] = [];
  // Looked at again: the first look can have taken a while.
  for (const hash of await unnamed(roomId, due)) {
    try {
      if (!(await marks.claim(roomId, hash))) continue;
      await files.deleteFile(roomId, hash);
      gone.push(hash);
    } finally {
      await marks.release(roomId, hash);
    }
  }
  return gone;
}
