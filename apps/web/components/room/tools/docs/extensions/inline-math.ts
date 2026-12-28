/** A formula in a line of text, in the shared schema: its LaTeX, which reads as $a^2$ wherever it's copied as text. */
import { mergeAttributes, Node } from "@tiptap/react";

export const INLINE_MATH = "inlineMath";

export const InlineMath = Node.create({
  name: INLINE_MATH,
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return { tex: { default: "", parseHTML: (element) => element.getAttribute("data-tex") ?? "", renderHTML: (attrs) => ({ "data-tex": attrs.tex }) } };
  },

  parseHTML() {
    return [{ tag: "span[data-tex]" }];
  },

  renderHTML({ node, HTMLAttributes }) {
    return ["span", mergeAttributes(HTMLAttributes, { class: "cc-maths" }), `$${node.attrs.tex}$`];
  },

  renderText({ node }) {
    return `$${node.attrs.tex}$`;
  },
});
