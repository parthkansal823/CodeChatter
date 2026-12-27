/** A page's content as Tiptap's JSON, read from the shared document without an editor. */
import * as Y from "yjs";

import type { DocNode } from "./markdown.js";

const marksOf = (attributes: Record<string, unknown> | undefined): DocNode["marks"] =>
  // Two marks of one kind on the same words are kept apart by a hash after their name.
  Object.entries(attributes ?? {}).map(([name, attrs]) => ({ type: name.replace(/--.*$/, ""), ...(attrs !== null && typeof attrs === "object" && { attrs: attrs as Record<string, unknown> }) }));

export function docNodes(parent: Y.XmlFragment | Y.XmlElement): DocNode[] {
  return parent.toArray().flatMap((child): DocNode[] => {
    if (child instanceof Y.XmlText)
      return (child.toDelta() as Array<{ insert: unknown; attributes?: Record<string, unknown> }>).flatMap(({ insert, attributes }) =>
        typeof insert === "string" && insert ? [{ type: "text", text: insert, marks: marksOf(attributes) }] : [],
      );
    return child instanceof Y.XmlElement ? [{ type: child.nodeName, attrs: child.getAttributes(), content: docNodes(child) }] : [];
  });
}
