import { isKeyFile, isPrivateFile, placeSecrets, readSettings, secretPlaces } from "@codechatter/contracts";
import { flatten, listTree, textOf } from "@codechatter/workspace-model";
import type * as Y from "yjs";

/** A file with secrets in it: what they are, and where the first is. */
export type FileSecrets = { path: string; line: number; what: string[] };

const lineAt = (text: string, offset: number) => text.slice(0, offset).split("\n").length;

/** The files somebody who can read the room could take a key from: the ones that keep them (.env, keys), then code with one written in it. */
export function secretsInFiles(files: ReadonlyArray<{ path: string; text: string }>): FileSecrets[] {
  const kept: FileSecrets[] = [];
  const written: FileSecrets[] = [];
  for (const { path, text } of files) {
    if (!text.trim()) continue;
    if (!isPrivateFile(path)) {
      const found = placeSecrets([{ path, content: text }]);
      if (found.length) written.push({ path, line: found[0]!.line, what: [...new Set(found.map((one) => one.kind))] });
      continue;
    }
    const places = secretPlaces(text, { path });
    if (!places.length) continue;
    const names = isKeyFile(path) ? [] : readSettings(text).flatMap(({ name, start }) => (name && places.some((place) => place.start <= start && start < place.end) ? [name] : []));
    kept.push({ path, line: lineAt(text, places[0]!.start), what: names.length ? [...new Set(names)] : [isKeyFile(path) ? "Private key" : "Password or key"] });
  }
  return [...kept, ...written];
}

export const secretsInRoom = (doc: Y.Doc): FileSecrets[] =>
  secretsInFiles(flatten(listTree(doc)).flatMap(({ kind, blob, path, id }) => (kind === "file" && !blob ? [{ path, text: textOf(doc, id)?.toString() ?? "" }] : [])));
