/** Where a design's code goes: what the room's files suggest making, and a name for the file that isn't taken. */
import type { Files } from "@/components/room/setup/project-files";

import type { Target } from "./answer";

export type Project = {
  target: Target;
  typescript: boolean;
  /** Where React components go, with a slash at its end; "" for the top. */
  folder: string;
};

const SKIPPED = /(?:^|\/)(?:node_modules|dist|build|\.next|\.git)\//;
const folderOf = (path: string) => path.slice(0, path.lastIndexOf("/") + 1);
const depth = (path: string) => path.split("/").length;

function usesReact(manifest: string): boolean {
  try {
    const { dependencies, devDependencies, peerDependencies } = (JSON.parse(manifest) ?? {}) as Record<string, unknown>;
    return [dependencies, devDependencies, peerDependencies].some((list) => typeof list === "object" && list !== null && Object.hasOwn(list, "react"));
  } catch {
    return false;
  }
}

/** React when a package.json has it, or when there are components without one; the plain page otherwise. */
export function projectOf({ paths, read }: Files): Project {
  const own = paths.filter((path) => !SKIPPED.test(path));
  const manifest = own
    .filter((path) => /(?:^|\/)package\.json$/.test(path))
    .sort((a, b) => depth(a) - depth(b) || a.localeCompare(b))
    .find((path) => usesReact(read(path)));
  const root = manifest ? folderOf(manifest) : "";
  const inside = own.filter((path) => path.startsWith(root));
  const components = inside.filter((path) => /\.[jt]sx$/.test(path));
  const folder = ["src/components/", "app/components/", "components/", "src/"].map((name) => root + name).find((name) => inside.some((path) => path.startsWith(name))) ?? root;
  return {
    target: manifest || components.length > 0 ? "react" : "html",
    // Either is fine in a project that has both; a new one with neither gets types.
    typescript: inside.some((path) => /(?:^|\/)tsconfig\.json$|\.tsx$/.test(path)) || components.length === 0,
    folder,
  };
}

const wordsOf = (name: string): string[] => name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").match(/[A-Za-z0-9]+/g) ?? [];

/** "Login screen" → "LoginScreen": the component's name, which has to be one JavaScript takes. */
export function componentName(name: string): string {
  let joined = "";
  for (const word of wordsOf(name)) {
    if (joined && joined.length + word.length > 40) break;
    joined += word[0]!.toUpperCase() + word.slice(1, 40);
  }
  return /^[A-Z]/.test(joined) ? joined : `Design${joined}`;
}

function pageName(name: string): string {
  let joined = "";
  for (const word of wordsOf(name)) {
    if (joined && joined.length + word.length > 40) break;
    joined += (joined && "-") + word.slice(0, 40).toLowerCase();
  }
  return joined || "design";
}

/** Numbered when it's taken, whatever its capitals: two files that differ only in those are one on Windows and macOS. */
export function pathFor(target: Target, name: string, { folder, typescript }: Project, taken: ReadonlySet<string>): string {
  const [base, end] = target === "react" ? [folder + componentName(name), typescript ? ".tsx" : ".jsx"] : [pageName(name), ".html"];
  for (let n = 1; ; n++) {
    const path = `${base}${n === 1 ? "" : target === "react" ? n : `-${n}`}${end}`;
    if (!taken.has(path.toLowerCase())) return path;
  }
}
