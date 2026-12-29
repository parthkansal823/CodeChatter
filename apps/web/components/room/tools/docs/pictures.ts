/** A page's pictures are the room's own files: which ones it can show, putting one from someone's device in the room, and finding a Markdown one. */
import { BLOB_MAX_BYTES, blobView, typeForName } from "@codechatter/contracts";
import { createBinaryFileAtPath, createFileAtPath, flatten, listTree, textOf, validateName, type TreeNode } from "@codechatter/workspace-model";
import type { PageImage } from "@codechatter/workspace-model/docs/images";
import { useCallback, useSyncExternalStore } from "react";
import type * as Y from "yjs";

import { BlobUploadError, blobUrl, fetchBlob, uploadBlob } from "@/lib/blobs";

import { copiedFrom, rememberPictures } from "./copied-pictures";

/** Which file a picture is; its words and its width are the page's. */
export type PictureFile = Omit<PageImage, "alt" | "width">;

/** Where pictures from someone's device go, so a page's pictures are files like any other. */
export const PICTURES_FOLDER = "docs/images";
export const PICTURE_TYPES = "image/png,image/jpeg,image/gif,image/webp,image/avif,image/bmp,image/svg+xml";
const SVG = "image/svg+xml";
const SVG_MAX_BYTES = 1024 * 1024;

const typeOf = (file: TreeNode) => file.blob?.type ?? typeForName(file.name);
export const isPicture = (file: TreeNode) => file.kind === "file" && blobView(typeOf(file)) === "image" && Boolean(file.blob ?? typeOf(file) === SVG);
export const pictureFile = (file: TreeNode): PictureFile => ({ fileId: file.id, path: file.path, sha256: file.blob?.sha256 ?? null, type: typeOf(file) });

/** An SVG is text in the room. As an image it runs no scripts and loads nothing. */
const svgUrl = (text: string) => `data:${SVG};charset=utf-8,${encodeURIComponent(text)}`;

/** Where to load a picture from: the file as it is now, or as it was when it was put on the page if the file has gone. Null when there's neither. */
export function usePictureSource(image: PageImage, files: TreeNode[], filesDoc: Y.Doc, roomId: string): { src: string | null; name: string } {
  const file = files.find((each) => each.id === image.fileId);
  const text = file && !file.blob && typeOf(file) === SVG ? textOf(filesDoc, file.id) : undefined;
  const subscribe = useCallback(
    (onChange: () => void) => {
      text?.observe(onChange);
      return () => text?.unobserve(onChange);
    },
    [text],
  );
  const svg = useSyncExternalStore(subscribe, () => text?.toString() ?? null, () => null);
  const sha256 = file?.blob?.sha256 ?? image.sha256;
  const path = file?.path ?? image.path ?? "";
  return { src: svg !== null ? svgUrl(svg) : sha256 ? blobUrl(roomId, sha256) : null, name: path.slice(path.lastIndexOf("/") + 1) || "picture" };
}

export class PictureError extends Error {}

/** Whether the browser can draw it: a page with a broken picture on it helps nobody. */
async function draws(src: string): Promise<boolean> {
  const image = new Image();
  image.src = src;
  return image.decode().then(() => true, () => false);
}

function freePath(files: TreeNode[], name: string): string {
  const taken = new Set(files.map((file) => file.path.toLowerCase()));
  const clean = name.replace(/[\\/]/g, "-");
  const given = validateName(clean) ? "picture.png" : clean;
  const dot = given.lastIndexOf(".");
  const [base, extension] = dot > 0 ? [given.slice(0, dot), given.slice(dot)] : [given, ""];
  for (let n = 1; ; n += 1) {
    const path = `${PICTURES_FOLDER}/${n === 1 ? given : `${base}-${n}${extension}`}`;
    if (!taken.has(path.toLowerCase())) return path;
  }
}

/** Puts a picture from this device among the room's files, or finds it there if it already is. */
export async function addPicture(file: File, { roomId, filesDoc, userId }: { roomId: string; filesDoc: Y.Doc; userId: string }): Promise<PictureFile> {
  const type = file.type || typeForName(file.name);
  if (blobView(type) !== "image") throw new PictureError(`${file.name} isn't a picture a page can show. Use a PNG, JPEG, GIF, WebP, AVIF or SVG file.`);
  if (file.size > (type === SVG ? SVG_MAX_BYTES : BLOB_MAX_BYTES)) throw new PictureError(`${file.name} is too big. Pictures can be up to ${type === SVG ? "1 MB as SVG" : "20 MB"}.`);
  const local = URL.createObjectURL(file);
  try {
    if (!(await draws(local))) throw new PictureError(`${file.name} can't be opened as a picture. The file may be damaged.`);
  } finally {
    URL.revokeObjectURL(local);
  }
  const files = () => flatten(listTree(filesDoc)).filter((node) => node.kind === "file");
  const made = (id: string) => pictureFile(files().find((node) => node.id === id)!);
  if (type === SVG) {
    const text = await file.text();
    const same = files().find((node) => isPicture(node) && !node.blob && textOf(filesDoc, node.id)?.toString() === text);
    // Its text is what the page shows. The bytes too are only for when the file has gone, so a server that keeps none is fine.
    const blob = await uploadBlob(roomId, file, file.name, SVG).catch(() => null);
    return { ...(same ? pictureFile(same) : made(createFileAtPath(filesDoc, freePath(files(), file.name), text, userId))), sha256: blob?.sha256 ?? null };
  }
  const blob = await uploadBlob(roomId, file, file.name, type).catch((error: unknown) => {
    throw new PictureError(error instanceof BlobUploadError ? (error.status === 503 ? "This server doesn't keep pictures: it has no object store set up." : error.message) : "The picture couldn't be sent. Check your connection and try again.");
  });
  const same = files().find((node) => node.blob?.sha256 === blob.sha256);
  return same ? pictureFile(same) : made(createBinaryFileAtPath(filesDoc, freePath(files(), file.name), blob, userId));
}

/** One of the room's pictures, for a page: an SVG is text there, so its bytes are stored too. */
export async function takePicture(file: TreeNode, roomId: string, filesDoc: Y.Doc): Promise<PictureFile> {
  const picture = pictureFile(file);
  if (picture.sha256) return picture;
  const blob = await uploadBlob(roomId, new Blob([textOf(filesDoc, file.id)?.toString() ?? ""]), file.name, SVG).catch(() => null);
  return { ...picture, sha256: blob?.sha256 ?? null };
}

/** Pictures copied from a page of this room, as they are now. */
export function pictureLeaves(images: PageImage[], files: TreeNode[], filesDoc: Y.Doc, roomId: string): void {
  rememberPictures(
    roomId,
    images.map((image) => {
      const file = files.find((each) => each.id === image.fileId);
      return { image, sha256: file?.blob?.sha256 ?? image.sha256, svg: file && !file.blob && typeOf(file) === SVG ? (textOf(filesDoc, file.id)?.toString() ?? null) : null };
    }),
  );
}

/** A pasted picture that's another file here, with the same bytes. Null for one that's this room's own, or isn't here. */
export function sameHere(image: PageImage, files: TreeNode[]): PictureFile | null {
  if (!image.sha256 || files.some((file) => file.id === image.fileId)) return null;
  const same = files.find((file) => file.blob?.sha256 === image.sha256);
  return same ? pictureFile(same) : null;
}

/** Whether a pasted picture is another room's, which this browser knows it was copied from. */
export function isElsewhere(image: PageImage, files: TreeNode[], roomId: string): boolean {
  if (files.some((file) => file.id === image.fileId)) return false;
  const from = copiedFrom(image);
  return from !== null && from.room !== roomId;
}

/** Brings another room's picture into this one: read as whoever pastes it, who has to see that room, and put here as if it were from their device. */
export async function bringPicture(image: PageImage, { roomId, filesDoc, userId }: { roomId: string; filesDoc: Y.Doc; userId: string }): Promise<PictureFile> {
  const from = copiedFrom(image);
  const name = image.path?.slice(image.path.lastIndexOf("/") + 1) || "picture.png";
  const type = image.type ?? typeForName(name);
  if (!from || (from.svg === null && !from.sha256)) throw new PictureError(`${name} couldn't come along. Copy it again from its room.`);
  const bytes = from.svg ?? (await fetchBlob(from.room, from.sha256!).catch(() => null));
  if (bytes === null) throw new PictureError(`${name} couldn't come along: it isn't in its room any more, or you can't see that room.`);
  return addPicture(new File([bytes], name, { type }), { roomId, filesDoc, userId });
}

/** The room's file that a picture in some Markdown is, by its path. */
export function findPicture(files: TreeNode[], src: string): PictureFile | null {
  const pictures = files.filter(isPicture);
  if (/^[a-z][a-z\d+.-]*:|^\/\//i.test(src)) return null;
  let path = src.replace(/[?#].*$/, "");
  try {
    path = decodeURIComponent(path);
  } catch {
    // As it's written, then.
  }
  // An organisation's export has pages beside a "files" folder; anything else starts at the room's top.
  path = path.replace(/^(\.{0,2}\/)+/, "");
  const file = pictures.find((each) => each.path === path) ?? pictures.find((each) => `files/${each.path}` === path);
  return file ? pictureFile(file) : null;
}
