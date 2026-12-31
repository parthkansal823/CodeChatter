import type * as Y from "yjs";

import { breakpointMap } from "./breakpoints.js";
import { allNodes, listTree, maps, type NodeKind, type NodeRecord } from "./model.js";
import { notebooks } from "./notebook.js";

/**
 * Deleted files. Deleting is soft (model.ts), so a file can be put back with everything typed in it meanwhile, but what's never taken away for good is
 * loaded by everyone who opens the room: programs that make files and delete them had one of ours at 5.5 MB, a quarter of which was files anyone could see.
 */

/** How long a deleted file can be put back. Checkpoints in History keep theirs whatever happens here. */
export const BIN_KEPT_MS = 30 * 24 * 60 * 60 * 1000;

export type BinEntry = {
  id: string;
  kind: NodeKind;
  name: string;
  /** The folder it was in, and goes back to; "" for the top. */
  folder: string;
  trashedAt: number;
  /** For a folder: the files that come back with it. */
  files: number;
};

function byFolder(nodes: NodeRecord[]): Map<string, NodeRecord[]> {
  const inside = new Map<string, NodeRecord[]>();
  for (const node of nodes) {
    if (!node.parentId) continue;
    const others = inside.get(node.parentId);
    if (others) others.push(node);
    else inside.set(node.parentId, [node]);
  }
  return inside;
}

/** `ids` and everything in them, however deep. */
function withInside(ids: Iterable<string>, inside: Map<string, NodeRecord[]>, goIn: (node: NodeRecord) => boolean = () => true): Set<string> {
  const all = new Set(ids);
  // A set gives what's added while it's gone through, and adds nothing twice: folders inside each other end too.
  for (const id of all) for (const node of inside.get(id) ?? []) if (goIn(node)) all.add(node.id);
  return all;
}

/** What was deleted, the latest first. What's in a deleted folder comes with the folder, and isn't listed by itself. */
export function binEntries(doc: Y.Doc): BinEntry[] {
  const nodes = allNodes(doc);
  const deleted = nodes.filter((node) => node.trashedAt);
  if (deleted.length === 0) return [];
  const inside = byFolder(nodes);
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const hidden = withInside(deleted.flatMap((node) => inside.get(node.id) ?? []).map((node) => node.id), inside);
  const paths = new Map<string, string>();
  const walk = (tree: ReturnType<typeof listTree>) => {
    for (const node of tree) {
      if (node.kind === "folder") paths.set(node.id, node.path);
      walk(node.children);
    }
  };
  walk(listTree(doc));
  return deleted
    .filter((node) => !hidden.has(node.id))
    .map((node) => ({
      id: node.id,
      kind: node.kind,
      name: node.name,
      folder: (node.parentId && paths.get(node.parentId)) || "",
      trashedAt: node.trashedAt!,
      files: node.kind === "folder" ? [...withInside([node.id], inside, (one) => !one.trashedAt)].filter((id) => byId.get(id)?.kind === "file").length : 0,
    }))
    .sort((a, b) => b.trashedAt - a.trashedAt);
}

/** Takes deleted files away for good: `ids`, or everything deleted before `before`. What isn't deleted stays, whatever is asked. Gives how many went. */
export function emptyBin(doc: Y.Doc, which: { ids: readonly string[] } | { before: number }): number {
  const nodes = allNodes(doc);
  const asked = "ids" in which ? new Set(which.ids) : null;
  const going = nodes.filter((node) => node.trashedAt && (asked ? asked.has(node.id) : "before" in which && node.trashedAt < which.before));
  if (going.length === 0) return 0;
  const all = withInside(going.map((node) => node.id), byFolder(nodes));
  doc.transact(() => {
    for (const id of all) {
      maps(doc).nodes.delete(id);
      maps(doc).contents.delete(id);
      notebooks(doc).delete(id);
      breakpointMap(doc).delete(id);
    }
  }, "workspace-model");
  return all.size;
}
