/** A picture on a page, in the shared schema: which of the room's files it is, what it shows and how wide it is. Never an address. */
import { mergeAttributes, Node } from "@tiptap/react";
import { PAGE_IMAGE, pageImage } from "@codechatter/workspace-model/docs/images";

export const PageImageNode = Node.create({
  name: PAGE_IMAGE,
  group: "block",
  atom: true,
  selectable: true,

  addAttributes() {
    // Written below, together; read back by parseHTML's getAttrs, which checks them.
    const attribute = (value: string | null = null) => ({ default: value, rendered: false, parseHTML: () => undefined });
    return { fileId: attribute(), path: attribute(), sha256: attribute(), type: attribute(), alt: attribute(""), width: attribute() };
  },

  parseHTML() {
    return [{ tag: "figure[data-room-image]", getAttrs: (element) => ({ ...pageImage({ ...element.dataset, sha256: element.dataset.sha }) }) }];
  },

  renderHTML({ node, HTMLAttributes }) {
    const { fileId, path, sha256, type, alt, width } = pageImage(node.attrs);
    const data = { "data-room-image": "", "data-file-id": fileId, "data-path": path, "data-sha": sha256, "data-type": type, "data-alt": alt, "data-width": width };
    return ["figure", mergeAttributes(HTMLAttributes, Object.fromEntries(Object.entries(data).filter(([, value]) => value !== null))), alt || path?.split("/").pop() || "Picture"];
  },

  renderText({ node }) {
    return pageImage(node.attrs).alt;
  },
});
