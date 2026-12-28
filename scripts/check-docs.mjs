// Checks the docs against the repository: `node scripts/check-docs.mjs`.
//   - every setting a service reads is in docs/configuration.md, and "Not passed" there is true of infra/compose.yaml
//   - every link between files, and to a heading in one, goes somewhere
//   - every alert has its part in docs/alerts.md, and nothing there is about one that's gone
//   - every tool in the app is in the user guide, and the roadmap's table says the same of each step as its own section
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(join(root, path), "utf8").replace(/\r\n/g, "\n");
const problems = [];

function* walk(dir, extensions) {
  for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
    if (["node_modules", "dist", ".next", "test"].includes(entry.name)) continue;
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) yield* walk(path, extensions);
    else if (extensions.some((end) => entry.name.endsWith(end)) && !/\.test\./.test(entry.name)) yield path;
  }
}

// The settings: the keys of each service's zod schema, and what's read straight from process.env.
const settings = new Map();
for (const path of ["apps/api/src/config/env.ts", "apps/runner/src/env.ts", "apps/collab/src/env.ts"])
  for (const [, name] of read(path).matchAll(/^ {2}([A-Z][A-Z0-9_]+):/gm)) settings.set(name, path);
for (const dir of ["apps/api/src", "apps/runner/src", "apps/collab/src", "apps/web/app", "apps/web/lib", "apps/web/components"])
  for (const path of walk(dir, [".ts", ".tsx"]))
    for (const [, name] of read(path).matchAll(/process\.env\.([A-Z][A-Z0-9_]+)/g)) settings.set(name, path);
const compose = `${read("infra/compose.yaml")}\n${read("infra/compose.monitoring.yaml")}`;
for (const [, name] of compose.matchAll(/\$\{([A-Z][A-Z0-9_]+)/g)) settings.set(name, "infra/compose.yaml");

// A setting the production stack won't start without has to be in the file people copy.
const example = read("infra/.env.production.example");
for (const name of new Set([...compose.matchAll(/\$\{([A-Z][A-Z0-9_]+):\?/g)].map(([, name]) => name)))
  if (!new RegExp(`^${name}=`, "m").test(example)) problems.push(`infra/.env.production.example: ${name} isn't there, and the production Compose files need it`);

const page = "docs/configuration.md";
const rows = new Map();
for (const line of read(page).split("\n").filter((line) => line.startsWith("| `")))
  for (const [, name] of line.split(" | ")[0].matchAll(/`([A-Z][A-Z0-9_]+)`/g)) rows.set(name, line);
for (const [name, path] of settings) if (!rows.has(name)) problems.push(`${page}: ${name} (${path}) isn't there`);
for (const [name, line] of rows) {
  if (!settings.has(name)) problems.push(`${page}: nothing reads ${name}`);
  if (/Not passed/.test(line) && compose.includes(`\${${name}`)) problems.push(`${page}: ${name} says "Not passed", but infra/compose.yaml passes it`);
}

// The links.
const slug = (heading) => heading.trim().toLowerCase().replace(/[`*]/g, "").replace(/[^\p{L}\p{N} _-]/gu, "").replace(/ /g, "-");
const anchors = (path) => new Set([...read(path).replace(/^```[\s\S]*?^```/gm, "").matchAll(/^#{1,6} (.+)$/gm)].map(([, heading]) => slug(heading)));
for (const path of ["README.md", "infra/helm/codechatter/README.md", ...walk("docs", [".md"])]) {
  const text = read(path).replace(/^```[\s\S]*?^```/gm, "").replace(/`[^`\n]*`/g, "");
  for (const [, link] of text.matchAll(/\]\(([^)\s]+)\)/g)) {
    if (/^[a-z]+:/i.test(link)) continue;
    const [file, anchor] = link.split("#");
    const target = file ? relative(root, resolve(root, dirname(path), decodeURIComponent(file))).replaceAll("\\", "/") : path;
    if (!existsSync(join(root, target))) problems.push(`${path}: ${link} isn't there`);
    else if (anchor && statSync(join(root, target)).isFile() && target.endsWith(".md") && !anchors(target).has(anchor)) problems.push(`${path}: no heading for ${link}`);
  }
}

// The alerts, and what to do about each.
const alerts = ["alerts.yml", "alerts.production.yml"].flatMap((name) => [...read(`infra/prometheus/${name}`).matchAll(/- alert: (\w+)/g)].map(([, alert]) => alert));
const explained = [...read("docs/alerts.md").matchAll(/^### (CodeChatter\w+)$/gm)].map(([, alert]) => alert);
for (const alert of alerts) if (!explained.includes(alert)) problems.push(`docs/alerts.md: ${alert} isn't there`);
for (const alert of explained) if (!alerts.includes(alert)) problems.push(`docs/alerts.md: there's no alert called ${alert}`);

// The tools, and the pathway.
const guide = read("docs/user-guide.md");
for (const [, label] of read("apps/web/components/room/tools/registry.ts").matchAll(/\blabel: "([^"]+)"/g))
  if (label !== "Interview" && !new RegExp(`\\b${label}\\b`).test(guide)) problems.push(`docs/user-guide.md: the ${label} tool isn't there`);
const roadmap = read("docs/roadmap.md");
const states = (pattern) => new Map([...roadmap.matchAll(pattern)].map(([, step, state]) => [step, state]));
const table = states(/^\| (\d+) · [^|]+\| (✅|🟡|⬜) \|/gmu);
for (const [step, state] of states(/^## Step (\d+) · .*?(✅|🟡|⬜)/gmu))
  if (table.get(step) !== state) problems.push(`docs/roadmap.md: step ${step} is ${state} in its section and ${table.get(step) ?? "missing"} in the table`);

if (problems.length > 0) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(`The docs match: ${rows.size} settings, and every link goes somewhere.`);
