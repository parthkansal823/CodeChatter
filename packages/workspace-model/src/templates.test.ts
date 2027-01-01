/** The templates hold together: files that can be made, settings that can be read, and the tests that the AI agent and the React Native app come with. */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { expect, test } from "vitest";
import * as Y from "yjs";

import { initDoc } from "./model.js";
import { TEMPLATE_FILES, templateFiles, type TemplateId } from "./templates.js";

const ids = Object.keys(TEMPLATE_FILES) as TemplateId[];

test.each(ids)("%s can be made into a room", (id) => {
  const files = templateFiles(id);
  expect(new Set(files.map(({ path }) => path.toLowerCase())).size).toBe(files.length);
  for (const { path, content } of files) {
    expect(path).toMatch(/^[\w.@[\]()+-]+(\/[\w.@[\]()+-]+)*$/);
    if (path.endsWith(".json") && !path.endsWith("tsconfig.json")) expect(() => JSON.parse(content), path).not.toThrow();
  }
  expect(() => initDoc(new Y.Doc(), id, files)).not.toThrow();
});

test("a README names only files its template has", () => {
  for (const id of ["docs-chat", "ai-agent", "mcp-server", "android", "expo", "flutter", "rails", "aspnet"] as const) {
    const files = templateFiles(id);
    const readme = files.find(({ path }) => path === "README.md")!.content;
    const table = readme.split("\n").filter((line) => line.startsWith("| `"));
    expect(table.length).toBeGreaterThan(3);
    for (const [, named] of table.join("\n").matchAll(/`([\w./-]+\.\w+|[\w-]+\/)`(?=[^|]*\|)/g)) {
      expect(files.some(({ path }) => path === named || path.startsWith(named!)), `${id}: ${named}`).toBe(true);
    }
  }
});

test.each([["ai-agent", 7], ["expo", 4]] as const)("%s's own tests pass", (id, passing) => {
  const folder = mkdtempSync(join(tmpdir(), `${id}-`));
  try {
    for (const { path, content } of templateFiles(id)) {
      mkdirSync(dirname(join(folder, path)), { recursive: true });
      writeFileSync(join(folder, path), content);
    }
    const said = execFileSync(process.execPath, ["--test", "--test-reporter=tap"], { cwd: folder, encoding: "utf8" });
    expect(said).toMatch(new RegExp(`^# pass ${passing}$`, "m"));
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}, 30_000);
