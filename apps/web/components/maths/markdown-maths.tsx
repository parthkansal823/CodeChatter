/**
 * Formulas in Markdown that react-markdown shows: `mathsAsCode()` makes each one code before it's parsed, and these make that code a formula again.
 * A ```math block is one too, as on GitHub.
 */
import { mathsIn } from "@codechatter/workspace-model/docs/maths";
import type { ReactNode } from "react";

import { Maths } from "./maths";

type Element = { tagName?: string; value?: string; properties?: { className?: unknown }; children?: Element[] };

/** What a `pre` element shows if it's a formula, or null. */
export function mathsBlock(pre: unknown, focusable = true): ReactNode | null {
  const code = (pre as Element | undefined)?.children?.find((child) => child.tagName === "code");
  const classes = code?.properties?.className;
  if (!Array.isArray(classes) || !classes.includes("language-math")) return null;
  const tex = (code?.children ?? []).map((child) => child.value ?? "").join("").trim();
  return tex ? <div className="my-3"><Maths tex={tex} block focusable={focusable} /></div> : null;
}

/** What a `code` element shows if it's a formula in a line, or null. */
export function mathsInLine(children: ReactNode): ReactNode | null {
  const tex = typeof children === "string" ? mathsIn(children) : null;
  return tex === null ? null : <Maths tex={tex} />;
}
