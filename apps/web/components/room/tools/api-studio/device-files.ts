/**
 * Files of a multipart form. One of the room's is found in the room when it's sent; one from someone's device stays there: the shared request has
 * only its name, and its bytes are in that person's page until it's closed. Everyone else picks their own.
 */
import { baseName, sentTypeForName, type FormPart, type SentPart } from "@codechatter/contracts";
import { flatten, listTree, textOf, type TreeNode } from "@codechatter/workspace-model";
import type * as Y from "yjs";

type Shared = { fileId?: string; fileName?: string };
type Pick = { file: File; row: string };
export type Picks = ReadonlyMap<string, Pick>;
/** What the row said when the file was picked: when someone has changed the row since, the pick was for something else. */
const said = ({ fileId, fileName }: Shared) => `${fileId ?? ""}|${fileName ?? ""}`;

/** One person's picks, by the form row's id. */
export class DeviceFiles {
  private picks: Picks = new Map();
  private readonly listeners = new Set<() => void>();

  /** `row` is what the shared row says from here on. */
  pick(rowId: string, file: File, row: Shared): void {
    this.picks = new Map(this.picks).set(rowId, { file, row: said(row) });
    this.listeners.forEach((listener) => listener());
  }

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  readonly snapshot = () => this.picks;
}

export function pickedFor(picks: Picks, row: Shared & { id?: string }): File | null {
  const pick = row.id === undefined ? undefined : picks.get(row.id);
  return pick && pick.row === said(row) ? pick.file : null;
}

/** The room's file behind a form row, wherever it has moved to since; a deleted one may have come back at its old path. */
export function roomFileOf(files: readonly TreeNode[], { fileId, fileName }: Shared): TreeNode | null {
  if (!fileId) return null;
  return files.find((file) => file.kind === "file" && file.id === fileId) ?? files.find((file) => file.kind === "file" && file.path === fileName) ?? null;
}

export class MissingFileError extends Error {}

/** Each part with its bytes, ready for multipartPieces. Files are read as they are now. */
export async function loadParts(parts: readonly FormPart[], from: { files: Y.Doc; picks: Picks; readBlob: (sha256: string) => Promise<ArrayBuffer> }): Promise<SentPart[]> {
  const tree = parts.some((part) => part.file?.fileId) ? flatten(listTree(from.files)) : [];
  return Promise.all(
    parts.map(async (part): Promise<SentPart> => {
      if (!part.file) return { name: part.name, contentType: part.contentType, bytes: part.value };
      const { rowId, fileId, fileName } = part.file;
      const type = (name: string) => part.contentType ?? sentTypeForName(name);
      const mine = pickedFor(from.picks, { id: rowId, fileId, fileName });
      if (mine) return { name: part.name, contentType: part.contentType ?? (mine.type || type(mine.name)), fileName: mine.name, bytes: mine };
      const file = roomFileOf(tree, { fileId, fileName });
      if (!file) {
        throw new MissingFileError(fileId ? `${fileName} isn't in this room any more. Choose another file for "${part.name}".` : `"${fileName}" is on someone's device, not in the room. Choose your own file for "${part.name}" in the Body tab.`);
      }
      const name = baseName(file.path);
      const bytes = file.blob ? new Uint8Array(await from.readBlob(file.blob.sha256)) : (textOf(from.files, file.id)?.toString() ?? "");
      return { name: part.name, contentType: type(name), fileName: name, bytes };
    }),
  );
}
