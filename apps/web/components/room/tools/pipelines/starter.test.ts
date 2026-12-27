import assert from "node:assert/strict";
import { test } from "node:test";
import { parse } from "yaml";

import { freePath, stagesFor, starterPipeline } from "./starter";

const files = (all: Record<string, string>) => ({ paths: Object.keys(all), read: (path: string) => all[path] ?? "" });
const names = (all: Record<string, string>) => stagesFor(files(all)).map((stage) => stage.name);

test("a JavaScript project's own scripts, checks side by side", () => {
  const stages = stagesFor(files({ "package.json": JSON.stringify({ scripts: { dev: "vite", lint: "eslint .", typecheck: "tsc --noEmit", test: "vitest run", build: "vite build" }, devDependencies: { vite: "8" } }), "pnpm-lock.yaml": "" }));
  assert.deepEqual(stages, [
    { name: "Install", run: "[ -d node_modules ] || (npx --yes pnpm install)" },
    { name: "Check", steps: [{ name: "Lint", run: "npm run lint" }, { name: "Types", run: "npm run typecheck" }] },
    { name: "Test", run: "npm test" },
    { name: "Build", run: "npm run build", keep: "dist" },
  ]);
  assert.equal("keep" in stagesFor(files({ "package.json": '{"scripts":{"build":"next build"}}' }))[0]!, false);
});

test("leaves out npm's placeholder test, and an install with nothing to install", () => {
  assert.deepEqual(names({ "package.json": JSON.stringify({ scripts: { lint: "eslint .", test: 'echo "Error: no test specified" && exit 1' } }) }), ["Lint"]);
});

test("a Python project, with its packages or without", () => {
  const listed = stagesFor(files({ "requirements.txt": "flask\n", "app.py": "", "tests/test_app.py": "" }));
  assert.match(listed[0]!.run!, /^\[ -d \.venv \] \|\| \(python3 -m venv \.venv && \.venv\/bin\/pip install -r requirements\.txt pytest\)$/);
  assert.equal(listed.at(-1)!.run, ".venv/bin/python -m pytest -q");
  assert.deepEqual(stagesFor(files({ "main.py": "", "test_main.py": "" })).map((stage) => stage.run), ["python3 -m compileall -q -x '/(\\.venv|venv|node_modules)/' .", "python3 -m pytest -q"]);
  assert.deepEqual(names({ "main.py": "" }), ["Check"]);
});

test("Go, Rust, Maven and Gradle", () => {
  assert.deepEqual(names({ "go.mod": "" }), ["Check", "Test", "Build"]);
  assert.deepEqual(names({ "Cargo.toml": "" }), ["Check", "Test"]);
  assert.deepEqual(names({ "pom.xml": "" }), ["Test", "Build"]);
  assert.equal(stagesFor(files({ "build.gradle.kts": "", gradlew: "" }))[0]!.run, "sh ./gradlew --no-daemon test");
});

test("goes by the project nearest the top, in its folder, and passes over what was installed", () => {
  const stages = stagesFor(files({ "node_modules/x/package.json": '{"scripts":{"test":"x"}}', "web/package.json": '{"scripts":{"test":"vitest run","lint":"eslint","typecheck":"tsc"}}', "web/packages/a/go.mod": "" }));
  assert.deepEqual(stages, [{ name: "Check", steps: [{ name: "Lint", run: "npm run lint", in: "web" }, { name: "Types", run: "npm run typecheck", in: "web" }] }, { name: "Test", run: "npm test", in: "web" }]);
  // A manifest that says nothing doesn't hide the one below it.
  assert.deepEqual(names({ "package.json": "{}", "api/go.mod": "" }), ["Check", "Test", "Build"]);
});

test("the file reads back as what it was made from, with nothing starting it yet", () => {
  const made = parse(starterPipeline(files({ "package.json": '{"scripts":{"test":"node --test"}}' })));
  assert.deepEqual(made, { name: "Check", stages: [{ name: "Test", run: "npm test" }] });
  const hello = parse(starterPipeline(files({ "README.md": "" }))) as { stages: { name: string }[] };
  assert.deepEqual(hello.stages.map((stage) => stage.name), ["Hello", "Look around"]);
  // What's commented out is right once the # is gone.
  const on = parse(starterPipeline(files({})).split("\n").filter((line) => /^# (?:on:| {2}\w)/.test(line)).map((line) => line.slice(2)).join("\n"));
  assert.deepEqual(on, { on: { schedule: "0 2 * * *", timezone: "UTC", commit: true, chat: "/check" } });
});

test("a name that's free", () => {
  assert.equal(freePath(["src/a.py"]), "pipelines/check.yaml");
  assert.equal(freePath(["pipelines/check.yaml", "pipelines/check-2.yml"]), "pipelines/check-3.yaml");
});
