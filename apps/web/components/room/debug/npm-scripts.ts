import type { LaunchConfig } from "./launch";

/** Scripts npm runs by itself around others, or when installing and publishing: nobody starts these. */
const LIFECYCLE = new Set([
  "preinstall",
  "install",
  "postinstall",
  "prepare",
  "prepublish",
  "prepublishOnly",
  "prepack",
  "postpack",
]);

/**
 * The scripts in the room's top package.json as debug configurations, so an app starts with its
 * breakpoints without a launch.json: every Node process a script starts is debugged.
 */
export function scriptConfigs(packageJson: string): LaunchConfig[] {
  let scripts: unknown;
  try {
    scripts = (JSON.parse(packageJson) as { scripts?: unknown } | null)?.scripts;
  } catch {
    // Half written, or not JSON: no scripts for now.
    return [];
  }
  if (!scripts || typeof scripts !== "object" || Array.isArray(scripts)) return [];
  const names = Object.entries(scripts)
    .filter((entry) => typeof entry[1] === "string" && entry[1].trim())
    .map(([name]) => name);
  const around = (name: string) => /^(pre|post)./.test(name) && names.includes(name.replace(/^(pre|post)/, ""));
  return names
    .filter((name) => !LIFECYCLE.has(name) && !around(name))
    .slice(0, 50)
    .map((script) => ({
      name: `npm run ${script}`,
      language: "javascript",
      program: null,
      module: null,
      runtimeExecutable: "npm",
      runtimeArgs: ["run-script", script],
      args: [],
      cwd: null,
      env: {},
      stopOnEntry: false,
      justMyCode: true,
    }));
}

/** The configuration as VS Code writes "Launch via NPM", for launch.json. */
export function scriptAsJson(config: LaunchConfig): string {
  return JSON.stringify(
    {
      name: config.name,
      type: "node",
      request: "launch",
      runtimeExecutable: config.runtimeExecutable,
      runtimeArgs: config.runtimeArgs,
      env: config.env,
    },
    null,
    2,
  );
}

/**
 * What to insert in a launch.json, and where, for one more configuration at the top of its
 * list, leaving the rest of the file (its comments, others' cursors) as it is. Null when the
 * file has no list of configurations to add to.
 */
export function addConfiguration(text: string, json: string): { index: number; insert: string } | null {
  // Strings and comments blanked out, so only the file's own brackets and names are left to find.
  const bare = text.replace(/"(?:[^"\\\n]|\\.)*"|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (token) =>
    token === '"configurations"' ? token : (token.startsWith('"') ? "x" : " ").repeat(token.length),
  );
  const list = /"configurations"\s*:\s*\[/.exec(bare);
  if (!list) return null;
  const index = list.index + list[0].length;
  const empty = /^\s*(\]|$)/.test(bare.slice(index));
  const lines = `\n${json}`.replace(/\n/g, "\n    ");
  return { index, insert: empty ? `${lines}\n  ` : `${lines},` };
}
