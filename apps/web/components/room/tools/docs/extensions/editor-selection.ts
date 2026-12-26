/** Keep custom keyboard commands aligned with the visible cursor when native selectionchange follows a click or drag. */
import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";

export function syncEditorCursor(view: EditorView): void {
  const selection = view.dom.ownerDocument.getSelection();
  if (!selection?.anchorNode || !selection.focusNode || !view.dom.contains(selection.anchorNode) || !view.dom.contains(selection.focusNode)) return;
  if (view.state.selection instanceof NodeSelection && !selection.isCollapsed) return;
  try {
    const anchor = view.posAtDOM(selection.anchorNode, selection.anchorOffset);
    const head = view.posAtDOM(selection.focusNode, selection.focusOffset);
    const next = TextSelection.between(view.state.doc.resolve(anchor), view.state.doc.resolve(head));
    if (!next.eq(view.state.selection)) view.dispatch(view.state.tr.setSelection(next));
  } catch { /* A remote edit may have removed the browser's selection node. */ }
}
