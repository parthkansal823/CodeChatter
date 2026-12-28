/** What the room's files say the project is, worked out again a moment after anyone changes them. */
"use client";

import { flatten, listTree, textOf } from "@codechatter/workspace-model";
import { useEffect, useState } from "react";
import type * as Y from "yjs";

export type Files = { paths: string[]; read: (path: string) => string };

export function filesOf(doc: Y.Doc): Files {
  const files = new Map(flatten(listTree(doc)).filter((node) => node.kind === "file").map((node) => [node.path, node.id]));
  // A manifest is small; nothing here needs more of a file than this.
  return { paths: [...files.keys()], read: (path) => textOf(doc, files.get(path) ?? "")?.toString().slice(0, 100_000) ?? "" };
}

/** `look` is called again after each change, so it has to be the same function every time: one from outside the component. */
export function useProjectFiles<T>(doc: Y.Doc, look: (files: Files) => T): T {
  const [found, setFound] = useState(() => look(filesOf(doc)));
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onUpdate = () => {
      clearTimeout(timer);
      timer = setTimeout(() => setFound(look(filesOf(doc))), 500);
    };
    doc.on("update", onUpdate);
    return () => {
      clearTimeout(timer);
      doc.off("update", onUpdate);
    };
  }, [doc, look]);
  return found;
}
