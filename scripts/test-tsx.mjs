/**
 * The unit tests that run on node:test, which `pnpm test` (vitest) doesn't: every *.test.ts of the web app and of collab.
 *
 *   pnpm test:tsx             both
 *   pnpm test:tsx web         one of them (web or collab)
 *
 * The web package has no tsx of its own, so its tests run with the runner's. Only the files git knows, or would, are run.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const root = fileURLToPath(new URL("..", import.meta.url));
const SUITES = { web: { from: "apps/runner", files: "apps/web/**/*.test.ts" }, collab: { from: "apps/collab", files: "apps/collab/src/**/*.test.ts" } };

const asked = process.argv.slice(2);
const unknown = asked.find((name) => !(name in SUITES));
if (unknown) {
  console.error(`There's no "${unknown}" here: choose from ${Object.keys(SUITES).join(" and ")}.`);
  process.exit(2);
}

let failed = false;
for (const name of asked.length ? asked : Object.keys(SUITES)) {
  const { from, files } = SUITES[name];
  const listed = execFileSync("git", ["-c", `safe.directory=${root.replaceAll("\\", "/").replace(/\/$/, "")}`, "ls-files", "-z", "--cached", "--others", "--exclude-standard", files], { cwd: root, encoding: "utf8" });
  const tests = listed.split("\0").filter(Boolean);
  if (!tests.length) {
    console.error(`No tests found for ${name}.`);
    failed = true;
    continue;
  }
  console.log(`== ${name}: ${tests.length} files`);
  const run = spawnSync(process.execPath, [join(root, from, "node_modules/tsx/dist/cli.mjs"), "--test", ...tests.map((file) => join(root, file))], { cwd: join(root, from), stdio: "inherit" });
  if (run.status !== 0) failed = true;
}
process.exit(failed ? 1 : 0);
