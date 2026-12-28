/** A page's content as Tiptap's JSON, read from the shared document without an editor. */
import * as Y from "yjs";

import type { DocNode } from "./markdown.js";

const marksOf = (attributes: Record<string, unknown> | undefined): DocNode["marks"] =>
  // Two marks of one kind on the same words are kept apart by a hash after their name.
  Object.entries(attributes ?? {}).map(([name, attrs]) => ({ type: name.replace(/--.*$/, ""), ...(attrs !== null && typeof attrs === "object" && { attrs: attrs as Record<string, unknown> }) }));

/** An element's own place in the shared document: the same for everyone, even before anyone gives the block an id. */
export function blockIdFromYType(type: Y.XmlElement): string {
  const identity = Y.createRelativePositionFromTypeIndex(type, 0).type!;
  return `y:${identity.client}:${identity.clock}`;
}

/** The code in the blocks with this id. More than one only in the moment before a copy gets an id of its own. */
export function codeBlocksById(parent: Y.XmlFragment | Y.XmlElement, id: string): Array<{ language: string; code: string }> {
  return parent.toArray().flatMap((child) => {
    if (!(child instanceof Y.XmlElement)) return [];
    if (child.nodeName !== "codeBlock") return codeBlocksById(child, id);
    if ((child.getAttribute("blockId") || blockIdFromYType(child)) !== id) return [];
    return [{ language: String(child.getAttribute("language") ?? ""), code: docNodes(child).map((node) => node.text ?? "").join("") }];
  });
}

export function docNodes(parent: Y.XmlFragment | Y.XmlElement): DocNode[] {
  return parent.toArray().flatMap((child): DocNode[] => {
    if (child instanceof Y.XmlText)
      return (child.toDelta() as Array<{ insert: unknown; attributes?: Record<string, unknown> }>).flatMap(({ insert, attributes }) =>
        typeof insert === "string" && insert ? [{ type: "text", text: insert, marks: marksOf(attributes) }] : [],
      );
    return child instanceof Y.XmlElement ? [{ type: child.nodeName, attrs: child.getAttributes(), content: docNodes(child) }] : [];
  });
}
