import { foldersUp, isPrivateFile } from "@codechatter/contracts";

import type { Change, FileMap } from "./merge";

type Rule = { matches: RegExp; not: boolean; folderOnly: boolean };

/** A .gitignore's lines, as git reads them. */
function rulesOf(text: string): Rule[] {
  return text.split(/\r?\n/).flatMap((line): Rule[] => {
    let pattern = line.replace(/(?<!\\)\s+$/, "");
    if (!pattern || pattern.startsWith("#")) return [];
    const not = pattern.startsWith("!");
    if (not) pattern = pattern.slice(1);
    const folderOnly = pattern.endsWith("/");
    pattern = pattern.replace(/\/$/, "");
    // With a slash before its end it's about this folder; without, about any below too.
    const anchored = pattern.includes("/");
    pattern = pattern.replace(/^\//, "");
    if (!pattern) return [];
    const source = pattern.replace(/\\(.)|\*\*\/|\/\*\*$|\*+|\?|\[(!?)((?:\\.|[^\]\\])+)\]|[^\w/ -]/g, (found, escaped?: string, no?: string, set?: string) => {
      if (escaped) return escaped.replace(/[^\w ]/g, "\\$&");
      if (found === "**/") return "(?:.*/)?";
      if (found === "/**") return "/.+";
      if (found.startsWith("*")) return "[^/]*";
      if (found === "?") return "[^/]";
      if (set) return `[${no ? "^" : ""}${set.replace(/[[^]/g, "\\$&")}]`;
      return `\\${found}`;
    });
    try {
      return [{ matches: new RegExp(`^${anchored ? "" : "(?:.*/)?"}${source}$`), not, folderOnly }];
    } catch {
      return []; // [z-a] and the like match nothing in git either
    }
  });
}

/** Whether a .gitignore in the room names this file, or a folder it's in. */
export function ignoredBy(files: FileMap): (path: string) => boolean {
  const kept = new Map<string, Rule[]>();
  const rulesIn = (folder: string) => {
    let rules = kept.get(folder);
    if (!rules) kept.set(folder, (rules = rulesOf(files.get(`${folder}.gitignore`) ?? "")));
    return rules;
  };
  const named = (path: string, isFolder: boolean) => {
    // The nearest .gitignore with something to say has the last word, and in it the last line.
    for (const folder of foldersUp(path)) {
      const rule = rulesIn(folder).findLast((one) => (isFolder || !one.folderOnly) && one.matches.test(path.slice(folder.length)));
      if (rule) return !rule.not;
    }
    return false;
  };
  return (path) => {
    const parts = path.split("/");
    return parts.some((_, i) => named(parts.slice(0, i + 1).join("/"), i < parts.length - 1));
  };
}

export type LeftOut = { path: string; why: "secrets" | "ignored" };

/** Which files don't go to GitHub from the room: new ones that hold secrets by their name (.env, keys), and new ones a .gitignore names. One that's there already goes on being committed, as in git. */
export function leaveOut(changes: readonly Change[], files: FileMap): { goes: Change[]; leftOut: LeftOut[] } {
  const ignored = ignoredBy(files);
  const goes: Change[] = [];
  const leftOut: LeftOut[] = [];
  for (const change of changes) {
    const why = change.kind !== "added" ? null : isPrivateFile(change.path) ? "secrets" : ignored(change.path) ? "ignored" : null;
    if (why) leftOut.push({ path: change.path, why });
    else goes.push(change);
  }
  return { goes, leftOut };
}

const some = (paths: string[]) => (paths.length > 3 ? `${paths.slice(0, 2).join(", ")} and ${paths.length - 2} more` : paths.join(", "));

/** "Left out: .env (holds secrets)." */
export function leftOutNote(leftOut: readonly LeftOut[]): string {
  const of = (why: LeftOut["why"]) => leftOut.filter((one) => one.why === why).map((one) => one.path);
  const [secrets, ignored] = [of("secrets"), of("ignored")];
  return [secrets.length > 0 && `${some(secrets)} (${secrets.length === 1 ? "it holds" : "they hold"} secrets)`, ignored.length > 0 && `${some(ignored)} (in .gitignore)`].filter(Boolean).join(", ");
}
