/** A page as it's printed or saved as a PDF: its title and every block, toggles open, without the editor's controls. Comments aren't on it. */
"use client";

import { pageBlocks } from "@codechatter/contracts";
import { resolverFor, type DocNode } from "@codechatter/workspace-model/docs/markdown";
import { pagePicture } from "@codechatter/workspace-model/docs/page-picture";
import { useMemo } from "react";

import { PublishedBlocks } from "@/components/published/published-blocks";

import { useDocs } from "./docs-context";

const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric" });

export function PagePaper({ title, icon, at, content }: { title: string; icon: string; at: number; content: DocNode }) {
  const docs = useDocs();
  const { filesDoc, roomId } = docs;
  const blocks = useMemo(() => {
    const names = resolverFor(docs);
    return pageBlocks(content.content ?? [], {
      mention: ({ kind, target, path, label }) => String((kind === "file" ? names.filePath(String(target)) : names.pageTitle(String(target))) || path || label || ""),
      picture: (attrs) => {
        const shown = pagePicture(attrs, filesDoc);
        return shown && { kind: "picture", ...shown };
      },
    });
  }, [content, docs, filesDoc]);
  return (
    <article>
      <h1 className="font-wide text-3xl font-semibold tracking-[-0.02em] [overflow-wrap:anywhere]">{icon && <span className="mr-2">{icon}</span>}{title}</h1>
      <p className="mt-2 mb-8 text-xs text-muted-foreground">Last changed {day.format(at)}</p>
      <PublishedBlocks blocks={blocks} pictures={`/api/rooms/${roomId}/blobs`} />
    </article>
  );
}
