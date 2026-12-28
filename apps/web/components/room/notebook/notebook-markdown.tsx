/** A notebook's Markdown, in a text cell or from the kernel, with its formulas drawn. Its look is the caller's. */
import { mathsAsCode } from "@codechatter/workspace-model/docs/maths";
import { useMemo } from "react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

import { mathsBlock, mathsInLine } from "@/components/maths/markdown-maths";

const remarkPlugins = [remarkGfm];

// A text cell is pressed to edit it, so nothing in it takes the focus.
const components: Components = {
  pre: ({ node, children }) => mathsBlock(node, false) ?? <pre>{children}</pre>,
  code: ({ children, className }) => mathsInLine(children) ?? <code className={className}>{children}</code>,
};

export function NotebookMarkdown({ text }: { text: string }) {
  const markdown = useMemo(() => mathsAsCode(text), [text]);
  return (
    <Markdown remarkPlugins={remarkPlugins} components={components}>
      {markdown}
    </Markdown>
  );
}

/** The formula in a kernel's LaTeX (SymPy's results), without the signs around it. */
export function texFrom(latex: string): string {
  const text = latex.trim();
  const inside = /^\$\$([\s\S]+)\$\$$/.exec(text) ?? /^\$([^$]+)\$$/.exec(text) ?? /^\\\[([\s\S]+)\\\]$/.exec(text) ?? /^\\\(([\s\S]+)\\\)$/.exec(text);
  return (inside?.[1] ?? text).trim();
}
