import * as Y from "yjs";

/**
 * The shared file tree of a room, as one Yjs document (`room:{id}:files`).
 *
 *   nodes:    Y.Map<nodeId, Y.Map{ kind, name, parentId, createdBy, createdAt, trashedAt?, blob? }>
 *   contents: Y.Map<nodeId, Y.Text>          (text files only)
 *   meta:     Y.Map{ schemaVersion, templateId }
 *
 * A binary file (an image, a PDF, a font) is a file node with a `blob` (its
 * SHA-256, size and type) and no Y.Text: the bytes are in the object store,
 * under the room. Replacing the bytes replaces the whole `blob` value.
 *
 * Rules that keep concurrent edits safe (ADR 0005, plan §4):
 *  - Paths are derived by walking parentId, never stored, so rename and move
 *    change one key and never touch file text.
 *  - A file's Y.Text is created in the same transaction as its node. Editors
 *    never create it lazily, which removes v1's double-seeding race.
 *  - Delete is soft (trashedAt), so edits racing a delete survive a restore.
 *    Re-creating a path makes a new node, so old text can't come back.
 */
export const SCHEMA_VERSION = 1;

export type NodeKind = "file" | "folder";

/** A binary file's bytes, by content: they live in the object store, not in the document. */
export interface BlobRef {
  /** Lowercase hex SHA-256 of the bytes. */
  sha256: string;
  size: number;
  /** Media type, e.g. image/png; application/octet-stream when unknown. */
  type: string;
}

export function isBlobRef(value: unknown): value is BlobRef {
  if (!value || typeof value !== "object") return false;
  const { sha256, size, type } = value as Record<string, unknown>;
  return (
    typeof sha256 === "string" &&
    /^[0-9a-f]{64}$/.test(sha256) &&
    typeof size === "number" &&
    Number.isSafeInteger(size) &&
    size >= 0 &&
    typeof type === "string" &&
    type.length > 0 &&
    type.length <= 255
  );
}

export interface NodeRecord {
  id: string;
  kind: NodeKind;
  name: string;
  parentId: string | null;
  createdBy: string | null;
  createdAt: number;
  trashedAt: number | null;
  /** Set for binary files; null for text files and folders. */
  blob: BlobRef | null;
}

export interface TreeNode extends NodeRecord {
  path: string;
  children: TreeNode[];
}

export function maps(doc: Y.Doc) {
  return {
    meta: doc.getMap<unknown>("meta"),
    nodes: doc.getMap<Y.Map<unknown>>("nodes"),
    contents: doc.getMap<Y.Text>("contents"),
  };
}

/**
 * A v4 UUID. crypto.randomUUID only exists in secure contexts (HTTPS or
 * localhost); a phone opening http://192.168.x.x has getRandomValues but not
 * randomUUID, so build one from it there.
 */
export function randomId(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") return globalThis.crypto.randomUUID();
  const b = globalThis.crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

const newId = randomId;

/** Names a file system and a URL can both carry. */
export function validateName(raw: string): string | null {
  const name = raw.trim();
  if (!name) return "Enter a name.";
  if (name === "." || name === "..") return "That name is reserved.";
  if (/[\\/]/.test(name)) return "Names can't contain slashes.";
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f]/.test(name)) return "Names can't contain control characters.";
  if (name.length > 255) return "Keep names under 255 characters.";
  return null;
}

/**
 * A name as part of a path. Ours are checked before they're kept (validateName), but anyone who may edit the room can write in its document with a
 * program of their own: a name that leads out of the room, or none at all, mustn't reach a path. Other odd names are what the sandbox's programs made.
 */
function nameOf(raw: unknown): string {
  // eslint-disable-next-line no-control-regex
  const name = typeof raw === "string" ? raw.replace(/[/\u0000]|\p{Surrogate}/gu, "_") : "";
  return name.trim() === "" || name === "." || name === ".." ? "_" : name;
}
const textOr = <T>(value: unknown, otherwise: T) => (typeof value === "string" ? value : otherwise);
const numberOr = <T>(value: unknown, otherwise: T) => (typeof value === "number" && Number.isFinite(value) ? value : otherwise);

function read(id: string, entry: Y.Map<unknown>): NodeRecord {
  const kind: NodeKind = entry.get("kind") === "folder" ? "folder" : "file";
  const blob = entry.get("blob");
  return {
    id,
    kind,
    name: nameOf(entry.get("name")),
    parentId: textOr(entry.get("parentId"), null),
    createdBy: textOr(entry.get("createdBy"), null),
    createdAt: numberOr(entry.get("createdAt"), 0),
    trashedAt: numberOr(entry.get("trashedAt"), null),
    blob: kind === "file" && isBlobRef(blob) ? { sha256: blob.sha256, size: blob.size, type: blob.type } : null,
  };
}

export function getNode(doc: Y.Doc, id: string): NodeRecord | null {
  const entry = maps(doc).nodes.get(id);
  return entry instanceof Y.Map ? read(id, entry) : null;
}

export function allNodes(doc: Y.Doc): NodeRecord[] {
  const out: NodeRecord[] = [];
  maps(doc).nodes.forEach((entry, id) => {
    if (entry instanceof Y.Map) out.push(read(id, entry));
  });
  return out;
}

/**
 * The nodes that show, by the folder they're shown in (null: the top). One in the bin takes everything in it along. Two people can move two folders into
 * each other at the same moment, which makes a circle that hangs from nothing: the first of them by id is shown at the top, the same for everyone, so
 * nothing in them is lost. So is a node whose folder is missing.
 *
 * Each node is gone through once: this runs on every change, on a server that does it for every room, and folders can be thousands deep.
 */
function shownByFolder(nodes: NodeRecord[]): Map<string | null, NodeRecord[]> {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const live = new Map<string, boolean>();
  const atTop = new Set<string>();
  for (const node of nodes) {
    // Up to the top one, a folder that's known already, or once around a circle.
    const way = new Map<string, NodeRecord>();
    let up: NodeRecord | undefined = node;
    while (up && !live.has(up.id) && !way.has(up.id)) {
      way.set(up.id, up);
      up = up.parentId ? byId.get(up.parentId) : undefined;
    }
    let shows = true;
    if (up && live.has(up.id)) shows = live.get(up.id)!;
    const below = [...way.values()];
    if (up && way.has(up.id)) {
      const circle = below.splice(below.indexOf(up));
      shows = circle.every((one) => !one.trashedAt);
      for (const one of circle) live.set(one.id, shows);
      atTop.add(circle.reduce((first, one) => (one.id < first.id ? one : first)).id);
    }
    for (const one of below.reverse()) {
      shows &&= !one.trashedAt;
      live.set(one.id, shows);
    }
  }
  const children = new Map<string | null, NodeRecord[]>();
  for (const node of nodes) {
    if (!live.get(node.id)) continue;
    const folder = node.parentId && byId.has(node.parentId) && !atTop.has(node.id) ? node.parentId : null;
    const siblings = children.get(folder);
    if (siblings) siblings.push(node);
    else children.set(folder, [node]);
  }
  return children;
}

/**
 * Two people can create "main.py" in the same folder at the same moment; both
 * nodes survive the merge. Every peer must show them identically, so the
 * rule is deterministic: the oldest node (then smallest id) keeps the name,
 * later ones get " (2)", " (3)", … before the extension.
 */
export function resolveSiblingNames(siblings: NodeRecord[]): Map<string, string> {
  const ordered = [...siblings].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  const taken = new Set<string>();
  const display = new Map<string, string>();
  // The number to try next for each name: the ones before it are taken, and trying them again for each of ten thousand files takes seconds.
  const next = new Map<string, number>();
  for (const node of ordered) {
    let name = node.name;
    const dot = node.kind === "file" ? node.name.lastIndexOf(".") : -1;
    const [stem, ext] = dot > 0 ? [node.name.slice(0, dot), node.name.slice(dot)] : [node.name, ""];
    if (taken.has(name.toLowerCase())) {
      const key = `${stem} (\0${ext}`.toLowerCase();
      let n = next.get(key) ?? 2;
      do name = `${stem} (${n++})${ext}`;
      while (taken.has(name.toLowerCase()));
      next.set(key, n);
    }
    taken.add(name.toLowerCase());
    display.set(node.id, name);
  }
  return display;
}

/** The live tree, folders first then A→Z, with derived paths. */
export function listTree(doc: Y.Doc): TreeNode[] {
  const children = shownByFolder(allNodes(doc));
  const build = (parentId: string | null, prefix: string, depth: number): TreeNode[] => {
    if (depth > 64) return [];
    const siblings = children.get(parentId) ?? [];
    const names = resolveSiblingNames(siblings);
    return siblings
      .map((node) => {
        const name = names.get(node.id)!;
        const path = prefix ? `${prefix}/${name}` : name;
        return { ...node, name, path, children: node.kind === "folder" ? build(node.id, path, depth + 1) : [] };
      })
      .sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name, undefined, { numeric: true }) : a.kind === "folder" ? -1 : 1));
  };
  return build(null, "", 0);
}

export function flatten(tree: TreeNode[]): TreeNode[] {
  return tree.flatMap((node) => [node, ...flatten(node.children)]);
}

export function pathOf(doc: Y.Doc, id: string): string | null {
  return flatten(listTree(doc)).find((n) => n.id === id)?.path ?? null;
}

export function findByPath(doc: Y.Doc, path: string): TreeNode | null {
  return flatten(listTree(doc)).find((n) => n.path === path) ?? null;
}

export function textOf(doc: Y.Doc, id: string): Y.Text | undefined {
  return maps(doc).contents.get(id);
}

/** A binary file's blob, or null for a text file, a folder or a missing node. */
export function blobOf(doc: Y.Doc, id: string): BlobRef | null {
  return getNode(doc, id)?.blob ?? null;
}

type NewNode = Omit<NodeRecord, "id" | "createdAt" | "trashedAt" | "blob">;

function insertNode(doc: Y.Doc, record: NewNode, content?: string | BlobRef): string {
  const id = newId();
  doc.transact(() => {
    const entry = new Y.Map<unknown>();
    entry.set("kind", record.kind);
    entry.set("name", record.name.trim());
    entry.set("parentId", record.parentId);
    entry.set("createdBy", record.createdBy);
    entry.set("createdAt", Date.now());
    if (record.kind === "file" && typeof content === "object") entry.set("blob", { ...content });
    maps(doc).nodes.set(id, entry);
    if (record.kind === "file" && typeof content !== "object") maps(doc).contents.set(id, new Y.Text(content ?? ""));
  }, "workspace-model");
  return id;
}

export function createFile(doc: Y.Doc, input: { name: string; parentId?: string | null; content?: string; createdBy?: string | null }): string {
  return insertNode(doc, { kind: "file", name: input.name, parentId: input.parentId ?? null, createdBy: input.createdBy ?? null }, input.content);
}

/** A binary file whose bytes are already in the object store (see BlobRef). */
export function createBinaryFile(doc: Y.Doc, input: { name: string; parentId?: string | null; blob: BlobRef; createdBy?: string | null }): string {
  if (!isBlobRef(input.blob)) throw new Error("not a valid blob");
  return insertNode(doc, { kind: "file", name: input.name, parentId: input.parentId ?? null, createdBy: input.createdBy ?? null }, input.blob);
}

export function createFolder(doc: Y.Doc, input: { name: string; parentId?: string | null; createdBy?: string | null }): string {
  return insertNode(doc, { kind: "folder", name: input.name, parentId: input.parentId ?? null, createdBy: input.createdBy ?? null });
}

/**
 * Give a file new bytes. A text file becomes a binary one (its Y.Text goes),
 * e.g. when a program in the sandbox writes an image over output.txt.
 */
export function setBlob(doc: Y.Doc, id: string, blob: BlobRef): void {
  if (!isBlobRef(blob)) throw new Error("not a valid blob");
  const entry = maps(doc).nodes.get(id);
  if (!entry || entry.get("kind") !== "file") return;
  const current = entry.get("blob");
  if (isBlobRef(current) && current.sha256 === blob.sha256 && current.type === blob.type) return;
  doc.transact(() => {
    entry.set("blob", { ...blob });
    maps(doc).contents.delete(id);
  }, "workspace-model");
}

/**
 * Give a file new text with the smallest edit (`setText`). A binary file
 * becomes a text one, with a fresh Y.Text.
 */
export function setFileText(doc: Y.Doc, id: string, next: string): void {
  const entry = maps(doc).nodes.get(id);
  if (!entry || entry.get("kind") !== "file") return;
  const text = textOf(doc, id);
  if (text && !entry.has("blob")) {
    setText(text, next);
    return;
  }
  doc.transact(() => {
    entry.delete("blob");
    maps(doc).contents.set(id, new Y.Text(next));
  }, "workspace-model");
}

export function rename(doc: Y.Doc, id: string, name: string): void {
  maps(doc).nodes.get(id)?.set("name", name.trim());
}

/** Move a node under a folder (null = root). Refuses moves into its own subtree. */
export function move(doc: Y.Doc, id: string, parentId: string | null): boolean {
  const seen = new Set<string>();
  for (let cursor = parentId; cursor && !seen.has(cursor); cursor = getNode(doc, cursor)?.parentId ?? null) {
    if (cursor === id) return false;
    seen.add(cursor);
  }
  maps(doc).nodes.get(id)?.set("parentId", parentId);
  return true;
}

export function trash(doc: Y.Doc, id: string): void {
  maps(doc).nodes.get(id)?.set("trashedAt", Date.now());
}

export function restore(doc: Y.Doc, id: string): void {
  maps(doc).nodes.get(id)?.delete("trashedAt");
}

/**
 * Create a file at `a/b/c.ts`, reusing folders that already exist at those
 * paths (seedFiles always makes new ones). Used when a file appears in the
 * sandbox, e.g. a program writes output.txt or `git clone` runs.
 */
export function createFileAtPath(doc: Y.Doc, path: string, content: string, createdBy: string | null = null): string {
  return createAtPath(doc, path, (name, parentId) => createFile(doc, { name, parentId, content, createdBy }), createdBy);
}

/** createFileAtPath for a binary file. */
export function createBinaryFileAtPath(doc: Y.Doc, path: string, blob: BlobRef, createdBy: string | null = null): string {
  return createAtPath(doc, path, (name, parentId) => createBinaryFile(doc, { name, parentId, blob, createdBy }), createdBy);
}

function createAtPath(doc: Y.Doc, path: string, make: (name: string, parentId: string | null) => string, createdBy: string | null): string {
  const parts = path.split("/");
  const name = parts.pop()!;
  let id = "";
  doc.transact(() => {
    let parentId: string | null = null;
    let prefix = "";
    for (const part of parts) {
      prefix = prefix ? `${prefix}/${part}` : part;
      const existing = findByPath(doc, prefix);
      parentId = existing?.kind === "folder" ? existing.id : createFolder(doc, { name: part, parentId, createdBy });
    }
    id = make(name, parentId);
  }, "workspace-model");
  return id;
}

/**
 * Make a Y.Text equal to `next` with the smallest single edit: the common
 * start and end are kept, only the middle is replaced. Someone typing
 * elsewhere in the file keeps their cursor and their unsent keystrokes.
 */
export function setText(text: Y.Text, next: string): void {
  const current = text.toString();
  if (current === next) return;
  let start = 0;
  const max = Math.min(current.length, next.length);
  while (start < max && current.charCodeAt(start) === next.charCodeAt(start)) start++;
  let end = 0;
  while (end < max - start && current.charCodeAt(current.length - 1 - end) === next.charCodeAt(next.length - 1 - end)) end++;
  // Don't split a surrogate pair (emoji) at either edge.
  if (start > 0 && isHighSurrogate(current.charCodeAt(start - 1))) start--;
  if (end > 0 && isLowSurrogate(current.charCodeAt(current.length - end))) end--;
  text.doc!.transact(() => {
    const removed = current.length - start - end;
    if (removed > 0) text.delete(start, removed);
    const inserted = next.slice(start, next.length - end);
    if (inserted) text.insert(start, inserted);
  });
}

const isHighSurrogate = (code: number) => code >= 0xd800 && code <= 0xdbff;
const isLowSurrogate = (code: number) => code >= 0xdc00 && code <= 0xdfff;

/** Create folders and files for `a/b/c.ts`-style paths (used by templates and imports). */
export function seedFiles(doc: Y.Doc, files: Array<{ path: string; content: string; blob?: BlobRef }>, createdBy: string | null = null): void {
  doc.transact(() => {
    const folders = new Map<string, string>();
    const ensureFolder = (path: string): string | null => {
      if (!path) return null;
      const existing = folders.get(path);
      if (existing) return existing;
      const slash = path.lastIndexOf("/");
      const parentId = ensureFolder(slash === -1 ? "" : path.slice(0, slash));
      const id = createFolder(doc, { name: slash === -1 ? path : path.slice(slash + 1), parentId, createdBy });
      folders.set(path, id);
      return id;
    };
    for (const file of files) {
      const slash = file.path.lastIndexOf("/");
      const parentId = ensureFolder(slash === -1 ? "" : file.path.slice(0, slash));
      const name = slash === -1 ? file.path : file.path.slice(slash + 1);
      if (file.blob) createBinaryFile(doc, { name, parentId, blob: file.blob, createdBy });
      else createFile(doc, { name, parentId, content: file.content, createdBy });
    }
  }, "workspace-model");
}

export function initDoc(
  doc: Y.Doc,
  templateId: string,
  files: Array<{ path: string; content: string; blob?: BlobRef; tests?: Array<{ input: string; expected: string }> }>,
): void {
  doc.transact(() => {
    const { meta } = maps(doc);
    meta.set("schemaVersion", SCHEMA_VERSION);
    meta.set("templateId", templateId);
    seedFiles(doc, files);
    // Test cases for the Tests tab live in map "tests", keyed by file id.
    const tests = doc.getMap<Y.Array<Y.Map<string>>>("tests");
    for (const file of files) {
      if (!file.tests?.length) continue;
      const node = findByPath(doc, file.path);
      if (!node) continue;
      const cases = new Y.Array<Y.Map<string>>();
      cases.push(
        file.tests.map((test) => {
          const entry = new Y.Map<string>();
          entry.set("id", newId());
          entry.set("input", test.input);
          entry.set("expected", test.expected);
          return entry;
        }),
      );
      tests.set(node.id, cases);
    }
  }, "workspace-model");
}

export function isInitialised(doc: Y.Doc): boolean {
  return maps(doc).meta.get("schemaVersion") !== undefined;
}
