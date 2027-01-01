/** A formula, drawn: in Docs, published pages, a README's preview, notebooks and the AI's answers. Until KaTeX has loaded, and when there's a mistake in it, it's shown as it was written. */
"use client";

import { useMemo, useSyncExternalStore } from "react";

import { cn } from "@/lib/utils";

import type { drawMaths } from "./draw-maths";

let draw: typeof drawMaths | null = null;
let loading = false;
const waiting = new Set<() => void>();

function subscribe(onLoad: () => void) {
  waiting.add(onLoad);
  if (!draw && !loading) {
    loading = true;
    import("./load-maths")
      .then((loaded) => {
        draw = loaded.drawMaths;
        for (const each of waiting) each();
      })
      // Offline, say. The next formula to appear tries again.
      .catch(() => {})
      .finally(() => {
        loading = false;
      });
  }
  return () => void waiting.delete(onLoad);
}

// A formula can move what's in it (\kern, \raisebox), but not over the rest of the page.
const KEPT_IN = "[clip-path:inset(-0.75em_-0.25em)]";

type MathsProps = {
  tex: string;
  block?: boolean;
  /** Say what's wrong under a mistake, rather than only on hover. */
  explain?: boolean;
  /** A wide one is scrolled with the keyboard too. Not inside something that is itself pressed, like a notebook's text cell. */
  focusable?: boolean;
};

export function Maths({ tex, block = false, explain = block, focusable = true }: MathsProps) {
  const drawer = useSyncExternalStore(subscribe, () => draw, () => null);
  const drawn = useMemo(() => drawer?.(tex, block), [drawer, tex, block]);
  const html = drawn && "html" in drawn ? drawn.html : null;
  const problem = drawn && "problem" in drawn ? drawn.problem : undefined;
  if (html !== null)
    return block ? (
      // KaTeX's own markup, with trust off: it has no links, addresses or scripts in it.
      <div {...(focusable && { role: "group", "aria-label": "Formula", tabIndex: 0 })} className="max-w-full overflow-x-auto overflow-y-hidden px-1 [&_.katex-display]:my-1" dangerouslySetInnerHTML={{ __html: html }} />
    ) : (
      <span className={cn("inline-block max-w-full [&_.katex]:text-[1.1em]", KEPT_IN)} dangerouslySetInnerHTML={{ __html: html }} />
    );
  const Box = block ? "div" : "span";
  return (
    <Box data-pending={drawer ? undefined : true} className={block ? "text-center" : undefined}>
      <Box title={problem} className={cn("font-mono text-[0.9em]", block ? "overflow-x-auto whitespace-pre" : "rounded-[3px] bg-muted px-[0.25em] py-[0.05em]")}>
        {tex}
      </Box>
      {problem && explain && <Box className={cn("text-xs text-muted-foreground", block ? "mt-1.5" : "mt-1 block")}>{problem}</Box>}
    </Box>
  );
}
