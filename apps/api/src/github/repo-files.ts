import { createHash } from "node:crypto";

import { blobKey, blobMarker, COMMIT_LIMITS, markedBlob, MAX_FINDINGS, scanSecrets, typeForName, type BlobRef, type SecretFinding } from "@codechatter/contracts";
import { BadRequestException, ConflictException, Inject, Injectable, Logger, PayloadTooLargeException, ServiceUnavailableException } from "@nestjs/common";

import type { RoomFiles } from "../blobs/room-files.js";
import { ROOM_FILES } from "../infra/tokens.js";
import type { PickedFiles, RepoFile } from "./import-files.js";

/** Files stored at once: a repository's icons are many and small. */
const AT_ONCE = 8;

const utf8 = new TextDecoder("utf-8", { fatal: true });
const missing = (path: string) => new ConflictException(`What was in ${path} isn't in this room any more. Upload it again or delete it, then retry.`);

/**
 * A repository's binary files, into a room and out of it. The room's copy of its repository names each one by its marker (blobMarker), as the file tree
 * does by its blob, and the bytes are where all of a room's binary files are (blobs/room-files.ts).
 */
@Injectable()
export class RepoFiles {
  private readonly logger = new Logger(RepoFiles.name);

  constructor(@Inject(ROOM_FILES) private readonly store: RoomFiles | null) {}

  /**
   * Keeps an import's binary files in the room, and gives every file as the room's copy of the repository has it. On a server without an object store
   * they stay out, and are counted.
   */
  async keep(roomId: string, picked: Pick<PickedFiles, "files" | "binaries">): Promise<{ files: RepoFile[]; withoutStore: number }> {
    const { store } = this;
    if (!store) return { files: picked.files, withoutStore: picked.binaries.length };
    const markers: RepoFile[] = [];
    const kept = new Set<string>();
    const queue = [...picked.binaries];
    const work = async () => {
      for (let file = queue.shift(); file; file = queue.shift()) {
        const blob: BlobRef = { sha256: createHash("sha256").update(file.data).digest("hex"), size: file.data.length, type: typeForName(file.path) };
        markers.push({ path: file.path, content: blobMarker(blob) });
        if (kept.has(blob.sha256)) continue;
        kept.add(blob.sha256);
        await store.putOnce(blobKey(roomId, blob.sha256), file.data, blob.type);
      }
    };
    try {
      await Promise.all(Array.from({ length: AT_ONCE }, work));
    } catch (error) {
      queue.length = 0;
      this.logger.warn(`a repository's binary files couldn't be kept in ${roomId}: ${String(error)}`);
      throw new ServiceUnavailableException("The repository's pictures and other binary files couldn't be saved just now. Try again in a moment.");
    }
    return { files: [...picked.files, ...markers].sort((a, b) => (a.path < b.path ? -1 : 1)), withoutStore: 0 };
  }

  /**
   * Looks over files about to go to GitHub: that each binary one is in the room and that there aren't too many. Returns the keys and passwords in them. A
   * large text file is kept as a binary one, so those that read as text are looked through as well.
   */
  async lookOver(roomId: string, files: ReadonlyArray<{ path: string; content: string | null }>): Promise<SecretFinding[]> {
    const found = scanSecrets(files);
    const blobs = files.flatMap(({ path, content }) => {
      const blob = markedBlob(content);
      return blob ? [{ path, blob }] : [];
    });
    if (blobs.length > COMMIT_LIMITS.binaries || blobs.reduce((sum, { blob }) => sum + blob.size, 0) > COMMIT_LIMITS.binaryBytes) {
      throw new PayloadTooLargeException(
        `That's more pictures and other binary files than GitHub takes at once from here (${COMMIT_LIMITS.binaries}, or ${COMMIT_LIMITS.binaryBytes / 1_000_000} MB together). Send some first, and the rest in another commit.`,
      );
    }
    // One at a time: each can be 20 MB.
    for (const { path, blob } of blobs) {
      if (typeForName(path) !== "application/octet-stream") {
        if (!(await this.store?.has(blobKey(roomId, blob.sha256)))) throw missing(path);
        continue;
      }
      const bytes = await this.bytes(roomId, blob, path);
      if (bytes.includes(0)) continue;
      let text: string;
      try {
        text = utf8.decode(bytes);
      } catch {
        continue;
      }
      found.push(...scanSecrets([{ path, content: text }]));
    }
    return found.slice(0, MAX_FINDINGS);
  }

  /** The bytes a marker stands for, from this room only. */
  async bytes(roomId: string, blob: BlobRef, path: string): Promise<Buffer> {
    const object = await this.store?.get(blobKey(roomId, blob.sha256));
    if (!object) throw missing(path);
    if (object.body.length !== blob.size) throw new BadRequestException(`${path} isn't the size it says it is.`);
    return object.body;
  }
}
