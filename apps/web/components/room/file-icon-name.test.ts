/** The names files' and folders' icons go by, and that each has a drawing.   pnpm exec tsx --test <absolute path>   (from apps/runner) */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { fileIconName, folderIconName } from "./file-icon-name";
import { FILE_EXTENSIONS, FILE_NAMES, FOLDER_NAMES, LIGHT_ICONS } from "./file-icons.generated";

const folder = join(import.meta.dirname, "../../public/file-icons");
const drawn = new Set(readdirSync(folder));

test("files get the icon VS Code's Material theme gives them", () => {
  const expected = {
    "main.py": "python", "index.ts": "typescript", "App.tsx": "react_ts", "app.js": "javascript", "App.jsx": "react", "main.go": "go", "lib.rs": "rust", "Main.java": "java",
    "index.html": "html", "styles.css": "css", "README.md": "readme", "notes.md": "markdown", "data.json": "json", "ci.yml": "yaml", "schema.sql": "database", "App.vue": "vue",
    "package.json": "nodejs", "Dockerfile": "docker", "dockerfile.dev": "docker", "compose.yaml": "docker", "Makefile": "makefile", "Cargo.toml": "toml", "go.mod": "go-mod",
    "tsconfig.json": "tsconfig", ".gitignore": "git", ".env": "tune", ".env.staging": "tune", "requirements.txt": "python-misc", "analysis.ipynb": "jupyter", "run.sh": "console",
    "sales.csv": "table", "warehouse.duckdb": "database", "flow.mmd": "mermaid", "photo.PNG": "image", "logo.svg": "svg", "paper.pdf": "pdf", "paper.tex": "tex",
  };
  assert.deepEqual(Object.fromEntries(Object.keys(expected).map((name) => [name, fileIconName(name)])), expected);
});

test("the longest ending wins", () => {
  assert.equal(fileIconName("orders.test.ts"), "test-ts");
  assert.equal(fileIconName("types.d.ts"), "typescript-def");
  assert.equal(fileIconName("orders.service.v2.ts"), "typescript");
});

test("a name that says nothing goes by what's in the file, or is just a file", () => {
  assert.equal(fileIconName("avatar", "image/png"), "image");
  assert.equal(fileIconName("bundle", "application/x-gzip"), "zip");
  assert.equal(fileIconName("blob", "application/octet-stream"), "file");
  assert.equal(fileIconName(""), "file");
  assert.equal(fileIconName("constructor"), "file");
  assert.equal(fileIconName("what.toString"), "file");
});

test("folders, open and closed, with dots and underscores around the name or not", () => {
  assert.equal(folderIconName("src", false), "folder-src");
  assert.equal(folderIconName("src", true), "folder-src-open");
  assert.equal(folderIconName(".github", false), "folder-github");
  assert.equal(folderIconName("__tests__", false), folderIconName("tests", false));
  assert.equal(folderIconName("node_modules", true), "folder-node-open");
  assert.equal(folderIconName("orders-and-invoices", false), "folder");
  assert.equal(folderIconName("___", true), "folder-open");
});

test("every icon a name can lead to has a drawing, with its licence beside them", () => {
  const icons = (lines: string[]) => lines.map((line) => line.split("/")[0]!);
  const wanted = [
    ...["file", "image", "audio", "video", "font", "zip", "tune", "docker"], ...icons(FILE_NAMES), ...icons(FILE_EXTENSIONS), ...LIGHT_ICONS.map((icon) => `${icon}_light`),
    ...["folder", ...icons(FOLDER_NAMES)].flatMap((icon) => [icon, `${icon}-open`]),
  ];
  assert.deepEqual(wanted.filter((icon) => !drawn.has(`${icon}.svg`)), []);
  assert.match(readFileSync(join(folder, "LICENSE"), "utf8"), /MIT License/);
});

test("the templates' logos are there too", () => {
  const source = readFileSync(join(import.meta.dirname, "../rooms/template-icon.tsx"), "utf8");
  const logos = [...source.slice(source.indexOf("const LOGOS"), source.indexOf("};")).matchAll(/: "([a-z-]+)"/g)].map((match) => match[1]!);
  assert.ok(logos.length > 20);
  assert.deepEqual(logos.filter((icon) => !drawn.has(`${icon}.svg`)), []);
  // The page says which have a second drawing, rather than carry the list for them.
  assert.deepEqual([...new Set(logos.filter((icon) => LIGHT_ICONS.includes(icon)))], ["next"]);
});

test("they're pictures and nothing else", () => {
  const risky = [...drawn].filter((name) => name.endsWith(".svg") && /<script|\son\w+\s*=|<foreignObject|<!ENTITY|javascript:/i.test(readFileSync(join(folder, name), "utf8")));
  assert.deepEqual(risky, []);
});
