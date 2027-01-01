/** An interview's report as it's printed or saved as a PDF. It has the candidate's own words in it, so no picture is loaded and no address can be pressed. */
"use client";

import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

const remarkPlugins = [remarkGfm];

const components: Components = {
  h1: ({ children }) => <h1 className="mb-4 font-wide text-2xl font-semibold tracking-[-0.02em] [overflow-wrap:anywhere]">{children}</h1>,
  h2: ({ children }) => <h2 className="mt-6 mb-2 border-b pb-1 text-base font-semibold [overflow-wrap:anywhere]">{children}</h2>,
  h3: ({ children }) => <h3 className="mt-4 mb-1.5 text-sm font-semibold">{children}</h3>,
  // Notes are typed in a plain box: their lines are kept.
  p: ({ children }) => <p className="my-2 whitespace-pre-line">{children}</p>,
  ul: ({ children }) => <ul className="my-2 list-disc space-y-0.5 pl-5">{children}</ul>,
  ol: ({ children }) => <ol className="my-2 list-decimal space-y-0.5 pl-5">{children}</ol>,
  table: ({ children }) => <table className="my-3 w-full border-collapse text-xs">{children}</table>,
  th: ({ children }) => <th className="border bg-panel px-2 py-1 text-left font-semibold">{children}</th>,
  // Only the last column has whole answers in it, so only there is a very long word broken anywhere.
  td: ({ children }) => <td className="border px-2 py-1 align-top last:[overflow-wrap:anywhere]">{children}</td>,
  a: ({ children, href }) => <>{children}{href && href !== String(children) && ` (${href})`}</>,
  img: ({ alt, src }) => <>{`[Picture: ${alt || (typeof src === "string" ? src : "")}]`}</>,
};

export function ReportPaper({ text }: { text: string }) {
  return (
    <article className="leading-relaxed">
      <Markdown remarkPlugins={remarkPlugins} components={components}>{text}</Markdown>
    </article>
  );
}
