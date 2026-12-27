import { VaultError, type DbHandle } from "@codechatter/db";

import type { RoomFiles } from "../blobs/room-files.js";

/** The store's clock and ours needn't agree, and a server of an older version may still be writing. */
const MARGIN_MS = 24 * 60 * 60 * 1000;
const AT_ONCE = 4;
const RECORDING = /^rooms\/[^/]+\/recordings\//;

/**
 * The object store's files under the newest key: what was put there before there was one, or under an
 * older one. `since` is when a pass last found them all in order, so later passes only look at what's
 * newer. `done` is false when the store couldn't be gone over to its end.
 * Only this database's rooms: another installation's files in the same bucket are under its own key.
 */
export async function resealFiles(
  sql: DbHandle["sql"],
  files: RoomFiles,
  id: string,
  since: Date | null,
  stopped: () => boolean,
  failed: (key: string, error: unknown) => void,
): Promise<{ sealed: number; unreadable: number; done: boolean }> {
  const did = { sealed: 0, unreadable: 0, done: false };
  let missed = 0;
  const again = async (key: string) => {
    const object = await files.get(key);
    if (!object) return;
    await files.put(key, object.body, object.contentType);
    did.sealed++;
  };
  const look = async (key: string) => {
    try {
      const has = await files.keyOf(key);
      if (has === null || has === id) return;
      // A binary file's bytes never change under its name. A recording may be deleted meanwhile, for good: whoever has its row goes first.
      if (!RECORDING.test(key)) return await again(key);
      await sql.begin(async (tx) => {
        await tx`select 1 from interview_recordings where key = ${key} for update`;
        await again(key);
      });
    } catch (error) {
      if (error instanceof VaultError) did.unreadable++;
      else missed++;
      failed(key, error);
    }
  };
  try {
    for await (const page of files.writtenSince(since && new Date(since.getTime() - MARGIN_MS))) {
      const roomOf = (key: string) => key.split("/")[1]!;
      const rooms = [...new Set(page.map(roomOf))];
      if (!rooms.length) continue;
      const ours = new Set((await sql<Array<{ id: string }>>`select id from rooms where id in ${sql(rooms)}`).map((room) => room.id));
      const keys = page.filter((key) => ours.has(roomOf(key)));
      for (let i = 0; i < keys.length; i += AT_ONCE) {
        if (stopped()) return did;
        await Promise.all(keys.slice(i, i + AT_ONCE).map(look));
      }
    }
  } catch (error) {
    failed("The object store", error);
    return did;
  }
  did.done = missed === 0;
  return did;
}
