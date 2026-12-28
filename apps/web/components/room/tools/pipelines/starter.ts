/**
 * A room's first pipeline, from its own files: what installs the project, its checks side by side, its tests and its build. It's a file like any other, so
 * what's wrong for a project is changed there. With nothing to go by, it's a small one that works, to change.
 */
import { stringify } from "yaml";

type Files = { paths: readonly string[]; read: (path: string) => string };
type Step = { name?: string; run: string; in?: string };
export type Stage = { name: string; run?: string; in?: string; keep?: string; steps?: Step[] };

const IGNORED = /(?:^|\/)(?:node_modules|vendor|target|dist|build|out|\.[^/]+|__pycache__|venv)\//;
const MANIFESTS = ["package.json", "go.mod", "Cargo.toml", "pom.xml", "build.gradle.kts", "build.gradle", "requirements.txt", "pyproject.toml"] as const;
const depth = (path: string) => path.split("/").length;
/** Installed once, then only if it's gone: a room has no internet unless its owner turns it on. */
const once = (folder: string, install: string) => `[ -d ${folder} ] || (${install})`;

function scriptsOf(text: string): { scripts: Record<string, string>; installs: boolean } {
  try {
    const json = JSON.parse(text) as Record<string, unknown>;
    const map = (value: unknown) => (value && typeof value === "object" ? (value as Record<string, unknown>) : {});
    const scripts = Object.fromEntries(Object.entries(map(json.scripts)).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
    return { scripts, installs: Object.keys({ ...map(json.dependencies), ...map(json.devDependencies) }).length > 0 };
  } catch {
    return { scripts: {}, installs: false };
  }
}

function javascript(text: string, has: (name: string) => boolean): Stage[] {
  const { scripts, installs } = scriptsOf(text);
  const manager = has("pnpm-lock.yaml") ? "npx --yes pnpm" : has("yarn.lock") ? "npx --yes yarn" : has("bun.lock") || has("bun.lockb") ? "npx --yes bun" : "npm";
  const checks = [
    ["Lint", ["lint"]],
    ["Types", ["typecheck", "type-check", "check-types", "tsc"]],
    ["Format", ["format:check", "check-format", "prettier:check"]],
  ] as const;
  const steps = checks.flatMap(([name, names]) => {
    const script = names.find((each) => scripts[each]);
    return script ? [{ name, run: `npm run ${script}` }] : [];
  });
  // npm init's own "test" only says there are none, and fails.
  const tests = scripts.test && !/no test specified/.test(scripts.test);
  return [
    ...(installs ? [{ name: "Install", run: once("node_modules", `${manager} install`) }] : []),
    ...(steps.length > 1 ? [{ name: "Check", steps }] : steps.map(({ name, run }) => ({ name, run }))),
    ...(tests ? [{ name: "Test", run: "npm test" }] : []),
    // What Vite builds is worth having. Where others put theirs isn't said here.
    ...(scripts.build ? [{ name: "Build", run: "npm run build", ...(/\bvite build\b(?!.*--outDir)/.test(scripts.build) && { keep: "dist" }) }] : []),
  ];
}

function python(files: Files, folder: string, listed: string, manifest: string | null): Stage[] {
  const inside = files.paths.filter((path) => path.startsWith(folder) && path.endsWith(".py") && !IGNORED.test(path));
  const tests = inside.filter((path) => /(?:^|\/)(?:test_[^/]*|[^/]*_test)\.py$/.test(path));
  // A project that says it needs pytest gets its own, with its other packages; the sandbox has one for the rest.
  const own = manifest !== null;
  const python = own ? ".venv/bin/python" : "python3";
  const pytest = own && !/\bpytest\b/.test(listed) ? " pytest" : "";
  return [
    ...(own ? [{ name: "Install", run: once(".venv", `python3 -m venv .venv && .venv/bin/pip install ${manifest === "requirements.txt" ? "-r requirements.txt" : "-e ."}${tests.length ? pytest : ""}`) }] : []),
    { name: "Check", run: "python3 -m compileall -q -x '/(\\.venv|venv|node_modules)/' ." },
    ...(tests.length ? [{ name: "Test", run: `${python} -m pytest -q` }] : []),
  ];
}

/** The stages the room's own files ask for, or none when they say nothing. */
export function stagesFor(files: Files): Stage[] {
  const paths = files.paths.filter((path) => !IGNORED.test(path));
  // The manifest nearest the top is the project. Two side by side are tried in the order above.
  const found = paths
    .filter((path) => (MANIFESTS as readonly string[]).includes(path.slice(path.lastIndexOf("/") + 1)))
    .sort((a, b) => depth(a) - depth(b) || MANIFESTS.findIndex((name) => a.endsWith(name)) - MANIFESTS.findIndex((name) => b.endsWith(name)) || a.localeCompare(b));
  for (const manifest of found) {
    const name = manifest.slice(manifest.lastIndexOf("/") + 1);
    const folder = manifest.slice(0, manifest.length - name.length);
    const has = (each: string) => files.paths.includes(folder + each);
    const text = files.read(manifest);
    const stages: Stage[] =
      name === "package.json" ? javascript(text, has)
      : name === "go.mod" ? [{ name: "Check", run: "go vet ./..." }, { name: "Test", run: "go test ./..." }, { name: "Build", run: "go build ./..." }]
      : name === "Cargo.toml" ? [{ name: "Check", run: "cargo check" }, { name: "Test", run: "cargo test" }]
      : name === "pom.xml" ? [{ name: "Test", run: "mvn -B test" }, { name: "Build", run: "mvn -B package -DskipTests", keep: "target/*.jar" }]
      : name.startsWith("build.gradle") ? [{ name: "Test", run: "gradle test" }] // the room's gradle runs the version its gradlew would
      : python(files, folder, text.toLowerCase(), name);
    const where = folder.replace(/\/$/, "");
    if (stages.length) return where ? stages.map((stage) => (stage.steps ? { ...stage, steps: stage.steps.map((step) => ({ ...step, in: where })) } : { ...stage, in: where })) : stages;
  }
  return paths.some((path) => path.endsWith(".py")) ? python(files, "", "", null) : [];
}

const HELLO: Stage[] = [
  { name: "Hello", run: 'echo "This runs in the room\'s sandbox, started by $PIPELINE_BY."' },
  { name: "Look around", steps: [{ name: "Files", run: "ls -la" }, { name: "Tools", run: "node --version\npython3 --version\n" }] },
];

const BEFORE = `# This room's checks, stage by stage. Open Pipelines and press Run.
# A stage runs one command (run), or several side by side (steps).

`;
const STARTS = `# Take the # off what should start it, then turn it on in Pipelines.
# on:
#   schedule: "0 2 * * *"   # every night at 02:00
#   timezone: UTC
#   commit: true            # after a commit in the sandbox
#   chat: /check            # when a chat message starts with this

`;

export function starterPipeline(files: Files): string {
  const stages = stagesFor(files);
  const list = (value: unknown) => stringify(value, { lineWidth: 0 });
  return `${BEFORE}${list({ name: "Check" })}\n${STARTS}${list({ stages: stages.length ? stages : HELLO })}`;
}

/** pipelines/check.yaml, or the first with a number that isn't there yet. */
export function freePath(paths: readonly string[], name = "check"): string {
  const taken = new Set(paths);
  for (let number = 1; ; number += 1) {
    const path = `pipelines/${name}${number === 1 ? "" : `-${number}`}.yaml`;
    if (!taken.has(path) && !taken.has(path.replace(/\.yaml$/, ".yml"))) return path;
  }
}
