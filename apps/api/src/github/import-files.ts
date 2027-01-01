import { asRoomText, BLOB_MAX_BYTES, REPO_LIMITS } from "@codechatter/contracts";

import type { TarEntry } from "./tar.js";

/** What a room takes from a repository, all together and of each file. */
export const IMPORT_LIMITS = { ...REPO_LIMITS, fileBytes: BLOB_MAX_BYTES as number };

/** A file as the room's copy of its repository has it: its text, or for a binary file its marker (blobMarker). */
export type RepoFile = { path: string; content: string };
/** `data` is a view into the archive, not a copy. */
export type BinaryFile = { path: string; data: Buffer };
export type PickedFiles = { files: RepoFile[]; binaries: BinaryFile[]; skipped: number; truncated: boolean };

/** A name the room's file tree keeps as it is (workspace-model's validateName, without trimming). */
// eslint-disable-next-line no-control-regex
const goodName = (name: string) => name.length > 0 && name.length <= 255 && name === name.trim() && name !== "." && name !== ".." && !/[\\\u0000-\u001f]/.test(name);

/**
 * The files of a GitHub tarball, paths relative to the repository (GitHub wraps it in one `owner-name-sha/` folder), the text ones apart from the binary
 * ones. Links, files over the size limit and names the file tree can't hold are skipped. So is what's past the room's limits, and then `truncated` is
 * set: the text files come first, as a project without a picture is worth more than one without its code.
 */
export function pickFiles(entries: TarEntry[], limits: typeof IMPORT_LIMITS = IMPORT_LIMITS): PickedFiles {
  const files: RepoFile[] = [];
  const others: BinaryFile[] = [];
  let skipped = 0;
  let textBytes = 0;
  let full = false;
  for (const { path: inArchive, type, data } of entries) {
    if (type === "directory" || type === "other") continue;
    const path = inArchive.split("/").slice(1).join("/");
    if (!path) continue;
    if (type === "link" || data.length > limits.fileBytes || !path.split("/").every(goodName)) {
      skipped++;
      continue;
    }
    const content = asRoomText(path, data);
    if (content === null) {
      others.push({ path, data });
      continue;
    }
    if (full || files.length >= limits.files || textBytes + data.length > limits.textBytes) {
      full = true;
      skipped++;
      continue;
    }
    textBytes += data.length;
    files.push({ path, content });
  }

  const binaries: BinaryFile[] = [];
  let binaryBytes = 0;
  let left = 0;
  for (const file of others) {
    if (files.length + binaries.length >= limits.files || binaryBytes + file.data.length > limits.binaryBytes) {
      left++;
      continue;
    }
    binaryBytes += file.data.length;
    binaries.push(file);
  }
  return { files, binaries, skipped: skipped + left, truncated: full || left > 0 };
}
