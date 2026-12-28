/** Where pictures go on a page, and keeping that place while one uploads and other people type. */
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { NodeSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { absolutePositionToRelativePosition, relativePositionToAbsolutePosition, ySyncPluginKey } from "@tiptap/y-tiptap";
import { PAGE_IMAGE } from "@codechatter/workspace-model/docs/images";

import type { PictureFile } from "./pictures";

/** A position that follows the words around it, whoever changes the page meanwhile. */
export function keepPlace(state: EditorState, position: number): (now: EditorState) => number {
  const sync = ySyncPluginKey.getState(state);
  if (!sync?.binding) return (now) => Math.min(position, now.doc.content.size);
  const place = absolutePositionToRelativePosition(position, sync.type, sync.binding.mapping);
  return (now) => {
    const then = ySyncPluginKey.getState(now);
    return relativePositionToAbsolutePosition(then.doc, then.type, place, then.binding.mapping) ?? now.selection.from;
  };
}

/** Puts pictures in an empty line's place, or after the block at `position`, and selects the last one. Null where none can go. */
export function insertPictures(state: EditorState, position: number, pictures: PictureFile[]): Transaction | null {
  const type = state.schema.nodes[PAGE_IMAGE];
  if (!type || pictures.length === 0) return null;
  const nodes: ProseMirrorNode[] = pictures.map((picture) => type.create({ ...picture, alt: "", width: null, blockId: crypto.randomUUID() }));
  const $at = state.doc.resolve(position);
  const place = (() => {
    if (!$at.parent.isTextblock && $at.parent.canReplaceWith($at.index(), $at.index(), type)) return { from: position, to: position };
    for (let depth = $at.depth; depth > 0; depth -= 1) {
      const [parent, index] = [$at.node(depth - 1), $at.index(depth - 1)];
      const empty = depth === $at.depth && $at.parent.type.name === "paragraph" && $at.parent.content.size === 0;
      if (empty && parent.canReplaceWith(index, index + 1, type)) return { from: $at.before(depth), to: $at.after(depth) };
      if (parent.canReplaceWith(index + 1, index + 1, type)) return { from: $at.after(depth), to: $at.after(depth) };
    }
    return null;
  })();
  if (!place) return null;
  const transaction = state.tr.replaceWith(place.from, place.to, nodes);
  const last = place.from + nodes.slice(0, -1).reduce((size, node) => size + node.nodeSize, 0);
  return transaction.setSelection(NodeSelection.create(transaction.doc, last)).scrollIntoView();
}

/** What someone pastes or drops, if it's pictures and not words that also come as one (a spreadsheet's cells do). */
export function picturesOf(data: DataTransfer | null): File[] {
  const files = [...(data?.files ?? [])].filter((file) => file.type.startsWith("image/"));
  return files.length && !data!.getData("text/plain").trim() ? files : [];
}

/** Pasted HTML's pictures are on other sites, which would learn who reads the page: they become links. */
export function linkPictures(html: string): string {
  if (!/<img\b/i.test(html)) return html;
  // An inert document: nothing in it loads or runs.
  const page = new DOMParser().parseFromString(html, "text/html");
  for (const image of page.querySelectorAll("img")) {
    const src = image.getAttribute("src") ?? "";
    if (!/^https?:\/\//i.test(src) || image.closest("a[href]")) {
      image.replaceWith(image.alt);
      continue;
    }
    const link = page.createElement("a");
    link.href = src;
    link.textContent = image.alt || src;
    image.replaceWith(link);
  }
  return page.body.innerHTML;
}
