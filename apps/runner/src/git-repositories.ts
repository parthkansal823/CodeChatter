/**
 * The repositories in a room's sandbox, for "Git in the sandbox": the top folder's, and those in folders up to three levels down (a frontend and a
 * backend side by side, a project cloned into one, a submodule). Folders that programs fill, like node_modules, are never looked in.
 */
import { GitPath, type GitRepository } from "@codechatter/contracts";

const MOST = 20;
/** `.git` in a folder three levels down is four names deep. */
const DEEPEST = 4;
const NOT_IN = ["node_modules", ".venv", "venv", "vendor", "target", ".cache", ".npm", ".gradle", "__pycache__"];

/**
 * Writes each repository's folder and branch, a NUL after each. Links aren't followed, so nothing outside the room's folder is found. The branch is empty
 * when HEAD isn't on one.
 */
export const FIND_REPOSITORIES = `find . -maxdepth ${DEEPEST} \\( ${NOT_IN.map((name) => `-name ${name}`).join(" -o ")} \\) -prune -o -name .git \\( -type d -o -type f \\) -prune -print0 |
  sort -z | head -z -n ${MOST * 2} | xargs -0 -r -n1 sh -c '
    folder=\${1%/.git}
    branch=$(git -c "safe.directory=$(cd "$folder" && pwd)" -C "$folder" symbolic-ref -q --short HEAD 2>/dev/null) || branch=
    printf "%s\\0%s\\0" "$folder" "$branch"
  ' cc-git`;

/** What FIND_REPOSITORIES wrote: the top folder's first, then by name. A folder the panel couldn't name back is left out. */
export function parseRepositories(raw: string): GitRepository[] {
  const parts = raw.split("\0");
  const found: GitRepository[] = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const folder = parts[i]!.replace(/^\.\/?/, "");
    if (folder && !GitPath.safeParse(folder).success) continue;
    found.push({ folder, branch: parts[i + 1] || null });
  }
  return found.sort((a, b) => (a.folder < b.folder ? -1 : a.folder > b.folder ? 1 : 0)).slice(0, MOST);
}
