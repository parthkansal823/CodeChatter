/** Code on a page: its language, Run with the output under it, and for Mermaid and maths the drawing under the text it's written in. */
"use client";

import { blockLanguage, type RunBlock } from "@codechatter/contracts";
import { NodeSelection } from "@tiptap/pm/state";
import { NodeViewContent, NodeViewWrapper, useEditorState, type Editor, type ReactNodeViewProps } from "@tiptap/react";
import { ySyncPluginKey } from "@tiptap/y-tiptap";
import { Check, Code2, Copy, Play, Sigma, Square, Workflow } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import * as Y from "yjs";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";

import { Maths } from "@/components/maths/maths";
import { useRoom } from "@/components/room/room-context";
import { useBlockRun, useRun } from "@/components/room/run-context";
import { Button } from "@/components/ui/button";
import { copyText } from "@/lib/clipboard";

import { CodeOutput } from "./code-output";
import { Diagram } from "./diagram";
import { blockIdFromYType } from "./extensions/block-move";

/** What the menu offers first; the rest of what the sandbox runs, and any other name already on the block, still work. */
const LANGUAGES: Array<{ group: string; items: Array<[value: string, label: string]> }> = [
  { group: "Drawn below", items: [["mermaid", "Diagram (Mermaid)"], ["math", "Formula (LaTeX)"]] },
  {
    group: "Can run here",
    items: ["python", "javascript", "typescript", "bash", "sql", "go", "rust", "java", "c", "cpp", "csharp", "kotlin", "ruby", "php", "r", "perl", "lua", "haskell", "elixir", "julia", "powershell"].map((name) => [
      name,
      blockLanguage(name)?.label ?? name,
    ]),
  },
  { group: "Text", items: [["json", "JSON"], ["yaml", "YAML"], ["html", "HTML"], ["css", "CSS"], ["diff", "Diff"], ["markdown", "Markdown"], ["dockerfile", "Dockerfile"]] },
];

/** The menu's own name for a language that's also called something else ("py", "sh"). */
function menuValue(language: string): string {
  const known = LANGUAGES.flatMap(({ items }) => items.map(([value]) => value));
  if (!language || known.includes(language)) return language;
  const extension = blockLanguage(language)?.extension;
  return known.find((value) => extension && blockLanguage(value)?.extension === extension) ?? language;
}

/** The block's id, or its place in the shared page if nobody has given it one: the runner finds it the same way. */
function blockIdOf(editor: Editor, node: ProseMirrorNode): string | null {
  if (typeof node.attrs.blockId === "string" && node.attrs.blockId) return node.attrs.blockId;
  const mapping = ySyncPluginKey.getState(editor.state)?.binding?.mapping as Map<Y.AbstractType<unknown>, ProseMirrorNode | ProseMirrorNode[]> | undefined;
  for (const [type, mapped] of mapping ?? []) if (mapped === node && type instanceof Y.XmlElement) return blockIdFromYType(type);
  return null;
}

export function CodeBlockView({ editor, node, getPos, updateAttributes, selectionInside, pageId }: ReactNodeViewProps & { pageId: string | null }) {
  const language = typeof node.attrs.language === "string" ? node.attrs.language : "";
  const kind = language === "mermaid" ? "diagram" : language === "math" ? "formula" : "code";
  const text = node.textContent;
  const editable = useEditorState({ editor, selector: ({ editor: e }) => e.isEditable });
  // Yours alone. A drawing's text opens when your caret goes into it, and stays until you hide it.
  const [open, setOpen] = useState(!text.trim());
  if (selectionInside && editable && !open) setOpen(true);
  const shown = kind === "code" || open;

  const toggle = () => {
    const pos = getPos();
    // Out of the text before it's hidden, or it would open again.
    if (open && selectionInside && pos !== undefined) editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, pos)));
    setOpen(!open);
  };
  const Icon = kind === "diagram" ? Workflow : kind === "formula" ? Sigma : Code2;
  const value = menuValue(language);
  const listed = LANGUAGES.some(({ items }) => items.some(([each]) => each === value));
  const label = LANGUAGES.flatMap(({ items }) => items).find(([each]) => each === value)?.[1] ?? blockLanguage(language)?.label ?? (language || "Code");

  return (
    <NodeViewWrapper className="cc-code" data-kind={kind}>
      <div contentEditable={false} className="flex min-h-7 items-center gap-1 border-b px-1.5 text-xs text-muted-foreground select-none">
        <Icon aria-hidden className="ml-1 size-3.5 shrink-0" />
        {editable ? (
          <select
            aria-label="Language"
            value={value}
            onChange={(event) => updateAttributes({ language: event.target.value || null })}
            className="h-6 min-w-0 rounded-sm bg-transparent px-1 text-xs hover:bg-accent hover:text-foreground max-sm:h-10"
          >
            <option value="">Plain text</option>
            {value && !listed && <option value={value}>{label}</option>}
            {LANGUAGES.map(({ group, items }) => (
              <optgroup key={group} label={group}>
                {items.map(([each, name]) => (
                  <option key={each} value={each}>
                    {name}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        ) : (
          <span className="truncate px-1">{label}</span>
        )}
        <span className="ml-auto flex shrink-0 items-center gap-0.5">
          {kind !== "code" && (
            <Button variant="ghost" size="xs" aria-expanded={open} onClick={toggle} className="max-sm:h-10">
              {open ? "Hide text" : editable ? "Edit text" : "Show text"}
            </Button>
          )}
          {kind === "code" && pageId && blockLanguage(language) && <RunButton editor={editor} node={node} pageId={pageId} />}
          <CopyButton text={text} />
        </span>
      </div>
      <pre hidden={!shown} aria-label={kind === "code" ? undefined : `${kind === "diagram" ? "Diagram" : "Formula"} text`}>
        <NodeViewContent<"code"> as="code" />
      </pre>
      <div contentEditable={false}>
        {kind === "diagram" && (
          <div className={shown ? "border-t" : undefined}>
            <Diagram text={text} id={blockIdOf(editor, node) ?? undefined} />
          </div>
        )}
        {kind === "formula" && (
          <div className={shown ? "border-t p-3" : "p-3"}>
            {text.trim() ? <Maths tex={text} block /> : <p className="text-xs text-muted-foreground">No formula yet.</p>}
          </div>
        )}
        {kind === "code" && pageId && <Output editor={editor} node={node} pageId={pageId} />}
      </div>
    </NodeViewWrapper>
  );
}

function Output({ editor, node, pageId }: { editor: Editor; node: ProseMirrorNode; pageId: string }) {
  const id = blockIdOf(editor, node);
  return id && <CodeOutput block={{ page: pageId, id }} />;
}

/** Run, or Stop while it runs, for people who may run code here. The sandbox takes the code from the shared page, so what runs is what everyone sees. */
function RunButton({ editor, node, pageId }: { editor: Editor; node: ProseMirrorNode; pageId: string }) {
  const { can } = useRoom();
  const { startBlock, starting, stop } = useRun();
  const id = blockIdOf(editor, node);
  const block: RunBlock | null = id ? { page: pageId, id } : null;
  const last = useBlockRun(block);
  if (!can("code.run") || !block) return null;
  if (last && !last.exit)
    return (
      <Button variant="ghost" size="xs" onClick={() => void stop()} className="max-sm:h-10">
        <Square /> Stop
      </Button>
    );
  const run = () => {
    const page = ySyncPluginKey.getState(editor.state)?.doc as Y.Doc | undefined;
    if (page && !starting) void startBlock(block, page);
  };
  return (
    // Not disabled while it starts: the keyboard's place on the page would be lost, and this is about to be Stop.
    <Button variant="ghost" size="xs" aria-busy={starting} aria-disabled={starting} className="aria-disabled:opacity-50 max-sm:h-10" disabled={!node.textContent.trim()} onClick={run} title="Runs in the room's sandbox. Everyone here sees the output.">
      <Play /> Run
    </Button>
  );
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    if (!(await copyText(text).catch(() => false))) return void toast.error("Couldn't copy it. Try selecting it.");
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };
  return (
    <Button variant="ghost" size="icon-xs" aria-label={copied ? "Copied" : "Copy code"} onClick={() => void copy()} className="max-sm:size-10">
      {copied ? <Check /> : <Copy />}
    </Button>
  );
}
