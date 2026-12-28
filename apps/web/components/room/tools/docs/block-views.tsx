/** How Docs shows the blocks that are more than text (code, diagrams, formulas, pictures), and how they get onto a page by typing, pasting and dropping. */
"use client";

import { Plugin, PluginKey, NodeSelection } from "@tiptap/pm/state";
import type { EditorView, NodeViewConstructor } from "@tiptap/pm/view";
import { Extension, InputRule, isiOS, ReactNodeViewRenderer, textblockTypeInputRule, type Editor, type ReactNodeViewProps } from "@tiptap/react";
import type { ComponentType } from "react";
import { PAGE_IMAGE } from "@codechatter/workspace-model/docs/images";

import { CodeBlockView } from "./code-block-view";
import { INLINE_MATH } from "./extensions/inline-math";
import { ImageView, type ChoosePicture } from "./image-view";
import { InlineMathView } from "./inline-math-view";
import { insertPictures, keepPlace, linkPictures, picturesOf } from "./insert-pictures";
import type { PictureFile } from "./pictures";

type BlockViewOptions = {
  /** The page whose code can run; null where it's only looked at (a saved version). */
  pageId: string | null;
  choose: ChoosePicture | null;
  /** Puts files from this device in the room. It says itself what went wrong with any that aren't in the answer. */
  upload: ((files: File[]) => Promise<PictureFile[]>) | null;
};

/** Pictures from this device, put where they were pasted or dropped once they're in the room. */
async function addFiles(editor: Editor, position: number, files: File[], upload: NonNullable<BlockViewOptions["upload"]>) {
  const place = keepPlace(editor.state, position);
  const pictures = await upload(files);
  if (editor.isDestroyed || !editor.isEditable) return;
  const transaction = insertPictures(editor.state, place(editor.state), pictures);
  if (transaction) editor.view.dispatch(transaction);
}

/**
 * A line break in code that no key press made: a phone's keyboard or its clipboard, or dictation. The browser would split the block's element in
 * two, outside the text the page keeps, and the screen would show code that nobody else has.
 */
function breakLine(view: EditorView, event: InputEvent): boolean {
  const { $from, $to } = view.state.selection;
  if (!view.editable || !event.cancelable || !$from.parent.type.spec.code || !$from.sameParent($to)) return false;
  if (event.inputType === "insertParagraph" || event.inputType === "insertLineBreak") {
    event.preventDefault();
    // ProseMirror presses Enter itself on an iPhone, a moment later.
    if (!isiOS()) view.someProp("handleKeyDown", (handle) => handle(view, new KeyboardEvent("keydown", { key: "Enter", keyCode: 13 })));
    return true;
  }
  if (!event.inputType.startsWith("insert") || !event.data?.includes("\n")) return false;
  event.preventDefault();
  view.dispatch(view.state.tr.insertText(event.data.replace(/\r\n?/g, "\n")).scrollIntoView());
  return true;
}

export const BlockViews = Extension.create<BlockViewOptions>({
  name: "blockViews",

  addOptions() {
    return { pageId: null, choose: null, upload: null };
  },

  addInputRules() {
    const { codeBlock, [INLINE_MATH]: maths } = this.editor.schema.nodes;
    return [
      // $$ and a space starts a formula of its own.
      textblockTypeInputRule({ find: /^\$\$\s$/, type: codeBlock!, getAttributes: { language: "math" } }),
      // $a^2$ is a formula in the line. "$5 and 10$" is money.
      new InputRule({
        find: /(?:^|[^\\$\w])\$(?!\d[\d.,]*\s)([^\s$](?:[^$]*[^\s$\\])?)\$$/,
        handler: ({ state, range, match }) => {
          const from = range.from + match[0].indexOf("$");
          state.tr.replaceWith(from, range.to, maths!.create({ tex: match[1] }));
        },
      }),
    ];
  },

  addKeyboardShortcuts() {
    return {
      // In code, the code first; again, the whole page.
      "Mod-a": ({ editor }) => {
        const { $from, $to, from, to } = editor.state.selection;
        if (!$from.parent.type.spec.code || !$from.sameParent($to) || (from === $from.start() && to === $from.end())) return false;
        return editor.commands.setTextSelection({ from: $from.start(), to: $from.end() });
      },
      // Enter on a selected formula opens it, like clicking.
      Enter: ({ editor }) => {
        const { selection } = editor.state;
        if (!(selection instanceof NodeSelection) || selection.node.type.name !== INLINE_MATH) return false;
        const element = editor.view.nodeDOM(selection.from);
        if (element instanceof HTMLElement) element.querySelector<HTMLElement>('[role="button"]')?.click();
        return true;
      },
    };
  },

  addProseMirrorPlugins() {
    const { editor } = this;
    const { pageId, choose, upload } = this.options;
    // The code block is StarterKit's, so its view is given here and not with its node.
    const view = (component: ComponentType<ReactNodeViewProps>): NodeViewConstructor => {
      const make = ReactNodeViewRenderer(component, { trackNodeViewPosition: false });
      return (node, editorView, getPos, decorations, innerDecorations) =>
        make({ editor, node, view: editorView, getPos: getPos as () => number, decorations, innerDecorations, extension: this as never, HTMLAttributes: {} } as unknown as Parameters<typeof make>[0]);
    };
    const Code = (props: ReactNodeViewProps) => <CodeBlockView {...props} pageId={pageId} />;
    const Picture = (props: ReactNodeViewProps) => <ImageView {...props} choose={choose} />;
    return [
      new Plugin({
        key: new PluginKey("blockViews"),
        props: {
          nodeViews: { codeBlock: view(Code), [PAGE_IMAGE]: view(Picture), [INLINE_MATH]: view((props) => <InlineMathView {...props} />) },
          handleDOMEvents: { beforeinput: breakLine },
          transformPastedHTML: linkPictures,
          handlePaste: (_view, event) => {
            const files = picturesOf(event.clipboardData);
            if (!files.length || !upload || !editor.isEditable) return false;
            void addFiles(editor, editor.state.selection.from, files, upload);
            return true;
          },
          handleDrop: (editorView, event) => {
            const files = picturesOf(event.dataTransfer);
            if (!files.length || !upload || !editor.isEditable) return false;
            const at = editorView.posAtCoords({ left: event.clientX, top: event.clientY });
            void addFiles(editor, at?.pos ?? editor.state.selection.from, files, upload);
            return true;
          },
        },
      }),
    ];
  },
});
