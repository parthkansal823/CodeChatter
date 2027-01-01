/** A page's Mermaid diagram, drawn from its text by the renderer that .mmd files and READMEs use: once it's near the screen, in the app's theme. */
"use client";

import { useMermaidDrawing } from "@/components/room/editor/use-mermaid-drawing";
import { useNearScreen } from "@/components/room/editor/use-near-screen";

/** What a diagram says it is (accTitle or a title line), for people who can't see it. */
const titleIn = (text: string) => /^\s*(?:accTitle\s*:|title\s*:?)\s*(\S.*)$/m.exec(text)?.[1]?.trim();

export function Diagram({ text, id }: { text: string; id: string | undefined }) {
  const { element, near } = useNearScreen<HTMLDivElement>();
  const { drawing, problem, empty } = useMermaidDrawing(text, near, id && `docs:${id}`);
  const title = titleIn(text);
  return (
    <div ref={element} className="min-w-0 text-xs">
      {problem && (
        <p role="alert" className="border-b px-3 py-2">
          {problem.line ? `Line ${problem.line}: ` : ""}
          {problem.message}
        </p>
      )}
      {drawing && !empty ? (
        <div role="region" aria-label="Diagram" tabIndex={0} className="max-h-[36rem] max-w-full overflow-auto p-3">
          {/* eslint-disable-next-line @next/next/no-img-element -- the shared strict Mermaid renderer's SVG stays isolated as an image */}
          <img
            src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(drawing.svg)}`}
            alt={title ? `Diagram: ${title}` : `Diagram (${drawing.type})`}
            className={problem ? "mx-auto block max-w-none opacity-40" : "mx-auto block max-w-none"}
          />
        </div>
      ) : (
        !problem && (
          <p role="status" data-pending={!empty || undefined} className="px-3 py-3 text-muted-foreground">
            {empty ? "Write a Mermaid diagram above, and it's drawn here." : near ? "Drawing the diagram…" : "The diagram will draw when it's near the screen."}
          </p>
        )
      )}
    </div>
  );
}
