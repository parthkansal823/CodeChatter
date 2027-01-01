import type { ObjectStore } from "@codechatter/auth/s3";
import { blobKey, roomBlobPrefix } from "@codechatter/contracts";
import { SEALED_START, sealedWith, type SealedBytes, type Vault } from "@codechatter/db";

import type { UnusedMarks } from "./unused-marks.js";

const ROOMS = "rooms/";
/** A binary file, by its room and its hash. Recordings are deeper. */
const BLOB = /^rooms\/([A-Z0-9]{6})\/([0-9a-f]{64})$/;
/** Files held in memory at once when they're copied: each can be 20 MB. */
const AT_ONCE = 3;

/**
 * Rooms' binary files and interviews' recordings, in the object store. Each is sealed under a key
 * of its own before it's sent there (ADR 0013), so the store, or a copy of it, shows names, sizes
 * and types, and nothing opens under another name. The rest of the app only has this, never the
 * store itself, so nothing can be written there as it is.
 */
export class RoomFiles {
  constructor(
    private readonly store: ObjectStore,
    private readonly vault: Vault,
    private readonly marks: Pick<UnusedMarks, "using"> | null = null,
  ) {}

  async has(key: string): Promise<boolean> {
    return (await this.store.head(key)) !== null;
  }

  async put(key: string, bytes: Uint8Array, contentType: string): Promise<void> {
    await this.store.put(key, this.vault.sealBytes("file", key, bytes) as unknown as Uint8Array, contentType);
  }

  /** The same bytes are stored once per room, whatever they're called. Someone's about to use them, so they aren't unused any more. */
  async putOnce(key: string, bytes: Uint8Array, contentType: string): Promise<void> {
    if (!(await this.isKept(key))) await this.put(key, bytes, contentType);
  }

  private async isKept(key: string): Promise<boolean> {
    const [, roomId, hash] = BLOB.exec(key) ?? [];
    if (roomId && hash) await this.marks?.using(roomId, hash);
    return this.has(key);
  }

  /** The hashes of a room's binary files. */
  async hashesOf(roomId: string): Promise<string[]> {
    const { keys } = await this.store.list(roomBlobPrefix(roomId), "/");
    return keys.flatMap((key) => BLOB.exec(key)?.[2] ?? []);
  }

  deleteFile(roomId: string, hash: string): Promise<void> {
    return this.store.delete(blobKey(roomId, hash));
  }

  /** Throws a VaultError for one that was changed, or sealed with a key this server doesn't have. */
  async get(key: string): Promise<{ body: Buffer; contentType: string } | null> {
    const object = await this.store.get(key);
    if (!object) return null;
    const plain = this.vault.openBytes("file", key, object.body as unknown as SealedBytes<"file">);
    return { body: Buffer.from(plain.buffer, plain.byteOffset, plain.byteLength), contentType: object.contentType };
  }

  /** Under each new name unless it's there already. Says which don't exist. The bytes come through here, as a copy needs a key of its own. */
  async copy(pairs: ReadonlyArray<{ from: string; to: string }>): Promise<Array<{ from: string; to: string }>> {
    const missing: Array<{ from: string; to: string }> = [];
    for (let i = 0; i < pairs.length; i += AT_ONCE) {
      await Promise.all(
        pairs.slice(i, i + AT_ONCE).map(async (pair) => {
          if (await this.isKept(pair.to)) return;
          const object = await this.get(pair.from);
          if (object) await this.put(pair.to, object.body, object.contentType);
          else missing.push(pair);
        }),
      );
    }
    return missing;
  }

  delete(key: string): Promise<void> {
    return this.store.delete(key);
  }

  /** Every file of a room. Returns how many went. */
  deleteRoom(roomId: string): Promise<number> {
    return this.store.deletePrefix(roomBlobPrefix(roomId));
  }

  /** The rooms that have files here, whether or not they still exist. */
  async rooms(): Promise<string[]> {
    const { prefixes } = await this.store.list(ROOMS, "/");
    return prefixes.flatMap((prefix) => /^rooms\/([^/]+)\/$/.exec(prefix)?.[1] ?? []);
  }

  /** Whether any of a room's files were written since a time. */
  async hasNewFiles(roomId: string, since: Date): Promise<boolean> {
    for await (const { objects } of this.store.pages(roomBlobPrefix(roomId))) if (objects.some((object) => object.modified >= since)) return true;
    return false;
  }

  /** What was written since a time, or everything, a page at a time: for sealing it again (vault/reseal-files.ts). */
  async *writtenSince(since: Date | null): AsyncGenerator<string[]> {
    for await (const { objects } of this.store.pages(ROOMS)) yield objects.filter((object) => !since || object.modified >= since).map((object) => object.key);
  }

  /** The key's id that it's sealed with: "" when it isn't sealed, null when it's gone. */
  async keyOf(key: string): Promise<string | null> {
    const start = await this.store.start(key, SEALED_START);
    return start && (sealedWith(start) ?? "");
  }
}
