import type * as Y from "yjs";

import { createBinaryFile, createFile, createFolder, getNode, listTree, trash, type BlobRef, type NodeKind, type TreeNode } from "./model.js";

/** A file or folder where the room shows it. */
export interface Place {
  id: string;
  kind: NodeKind;
  /** How many files are in it, folders in it included. */
  files: number;
}

type Spot = Place & { within: Folder; inside: Folder | null };
type Folder = {
  spot: Spot | null;
  /** By the names they're shown with. */
  children: Map<string, Spot>;
  lower: Set<string>;
  /** Those shown with a number, as another in the folder has their name: by the name they were given. */
  numbered: Map<string, Spot>;
};

const folder = (spot: Spot | null): Folder => ({ spot, children: new Map(), lower: new Set(), numbered: new Map() });

/**
 * Where everything in a room is, read once: for many changes one after another, as when a program in the sandbox makes thousands of files. findByPath and
 * createFileAtPath go through all of them again for each. It's right while the tree changes only through it, so make one, use it at once, and let it go.
 */
export class Places {
  private top = folder(null);
  /** A name came out differently from how it was asked for: everything is read again before the next look. */
  private stale = true;

  constructor(private readonly doc: Y.Doc) {}

  find(path: string): Place | null {
    return this.at(path);
  }

  /** The one that was given this name in this folder, but is shown with a number: "Log (2).txt" for "Log.txt" where there's a "log.txt". */
  called(path: string): Place | null {
    const slash = path.lastIndexOf("/");
    this.read();
    const into = slash === -1 ? this.top : this.at(path.slice(0, slash))?.inside;
    return into?.numbered.get(path.slice(slash + 1).trim()) ?? null;
  }

  /** Makes a file, and the folders on its way that aren't there. Its id. */
  create(path: string, content: string | BlobRef, createdBy: string | null = null): string {
    this.read();
    const parts = path.split("/");
    const name = parts.pop()!;
    let into = this.top;
    for (const part of parts) {
      const there = into.children.get(part);
      into = there?.inside ?? this.add(into, part, "folder", createFolder(this.doc, { name: part, parentId: into.spot?.id ?? null, createdBy })).inside!;
    }
    const where = { name, parentId: into.spot?.id ?? null, createdBy };
    const id = typeof content === "string" ? createFile(this.doc, { ...where, content }) : createBinaryFile(this.doc, { ...where, blob: content });
    this.add(into, name, "file", id);
    return id;
  }

  /** Puts what's there in the bin, with everything in it. */
  trash(path: string): void {
    const spot = this.at(path);
    if (!spot) return;
    trash(this.doc, spot.id);
    const name = path.slice(path.lastIndexOf("/") + 1);
    spot.within.children.delete(name);
    spot.within.lower.delete(name.toLowerCase());
    // The others with its name move up a number.
    if (spot.within.numbered.size > 0) this.stale = true;
    this.count(spot.within, -spot.files);
  }

  private at(path: string): Spot | null {
    this.read();
    let found: Spot | undefined;
    let into: Folder | null = this.top;
    for (const part of path.split("/")) {
      found = into?.children.get(part);
      if (!found) return null;
      into = found.inside;
    }
    return found ?? null;
  }

  private read(): void {
    if (!this.stale) return;
    this.stale = false;
    this.top = folder(null);
    const put = (nodes: TreeNode[], into: Folder) => {
      for (const node of nodes) {
        const spot = this.put(into, node.name, node.kind, node.id);
        const given = getNode(this.doc, node.id)?.name ?? node.name;
        if (given !== node.name && !into.numbered.has(given)) into.numbered.set(given, spot);
        if (spot.inside) put(node.children, spot.inside);
      }
    };
    put(listTree(this.doc), this.top);
  }

  private add(into: Folder, name: string, kind: NodeKind, id: string): Spot {
    const kept = getNode(this.doc, id)?.name ?? name;
    if (kept !== name || into.lower.has(name.toLowerCase())) this.stale = true;
    return this.put(into, name, kind, id);
  }

  private put(into: Folder, name: string, kind: NodeKind, id: string): Spot {
    const spot: Spot = { id, kind, files: 0, within: into, inside: null };
    if (kind === "folder") spot.inside = folder(spot);
    into.children.set(name, spot);
    into.lower.add(name.toLowerCase());
    if (kind === "file") {
      spot.files = 1;
      this.count(into, 1);
    }
    return spot;
  }

  private count(from: Folder, by: number): void {
    for (let up: Folder | null = from; up?.spot; up = up.spot.within) up.spot.files += by;
  }
}
