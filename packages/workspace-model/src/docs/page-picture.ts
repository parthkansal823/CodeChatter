/** The picture a page shows, as the room's files have it now. */
import type * as Y from "yjs";

import { blobOf, getNode, textOf } from "../model.js";
import { pageImage } from "./images.js";

/** `file` is what its bytes hash to, `svg` the drawing itself (SVGs are text in a room). Null for a file that isn't a picture, and where nobody has chosen one yet. */
export type PagePicture = { file: string | null; svg: string | null; alt: string; width: number | null };

/** The file as it is now, as the page shows it to the room, or the one that was put there once that's gone. */
export function pagePicture(attrs: Record<string, unknown> | undefined, files: Y.Doc | null): PagePicture | null {
  const { fileId, sha256, alt, width } = pageImage(attrs);
  const file = files && fileId ? getNode(files, fileId) : null;
  const svg = file && !file.blob ? (textOf(files!, fileId!)?.toString() ?? null) : null;
  if (svg !== null) return /<svg[\s>]/i.test(svg) ? { file: null, svg, alt, width } : null;
  const hash = (files && fileId && blobOf(files, fileId)?.sha256) || sha256;
  return hash ? { file: hash, svg: null, alt, width } : null;
}
