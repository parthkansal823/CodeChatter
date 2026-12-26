/**
 * Remakes the room's file and folder icons (public/file-icons/) and the map from names to them (components/room/file-icons.generated.ts) from the Material Icon
 * Theme, VS Code's best known icon set (MIT; its licence is kept beside the icons). Nothing is installed: the package is only unpacked and read.
 *   npm pack material-icon-theme@5.41.0 --ignore-scripts && tar -xzf material-icon-theme-5.41.0.tgz     (in a scratch folder)
 *   node scripts/file-icons.mjs <scratch folder>/package                                                (from apps/web)
 */
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";

const from = process.argv[2];
if (!from) {
  console.error("Say where the unpacked material-icon-theme package is.");
  process.exit(1);
}
const web = resolve(import.meta.dirname, "..");
const icons = join(web, "public/file-icons");
const { version, license } = JSON.parse(await readFile(join(from, "package.json"), "utf8"));
if (license !== "MIT") throw new Error(`The licence is ${license} now, not MIT: look before using it.`);
const theme = JSON.parse(await readFile(join(from, "dist/material-icons.json"), "utf8"));

/** Files the theme knows by their language rather than their name, and CodeChatter's own. */
const MORE_EXTENSIONS = { mmd: "mermaid", drawio: "drawio", duckdb: "database", parquet: "table", jsonl: "json", jsonc: "json", json5: "json", bib: "bibliography", ps1: "powershell", bat: "console", cmd: "console", fish: "console", zsh: "console", bash: "console", ini: "settings", cfg: "settings", conf: "settings", properties: "settings", diff: "diff", patch: "diff" };
const MORE_NAMES = { dockerfile: "docker", makefile: "makefile", "room.json": "settings", ".gitignore": "git", ".gitattributes": "git" };

const has = (icon) => Object.hasOwn(theme.iconDefinitions, icon);
const pick = (map, more) => {
  const out = new Map(Object.entries(map).map(([name, icon]) => [name.toLowerCase(), icon]));
  for (const [name, icon] of Object.entries(more)) if (!out.has(name) && has(icon)) out.set(name, icon);
  // A name with a folder in it ("workflows/ci.yml") is for the whole path; the icons here go by the name alone.
  return new Map([...out].filter(([name]) => !name.includes("/")));
};
const extensions = pick(theme.fileExtensions, MORE_EXTENSIONS);
const names = pick(theme.fileNames, MORE_NAMES);

// The theme lists each folder as name, .name, _name, -name and __name__: one is enough, as folderIcon() takes the marks off.
const bare = (name) => name.replace(/^[._-]+/, "").replace(/_+$/, "") || name;
const folders = new Map();
for (const [name, icon] of Object.entries(theme.folderNames)) if (!name.includes("/") && bare(name.toLowerCase()) === name.toLowerCase()) folders.set(name.toLowerCase(), icon);
for (const [name, icon] of Object.entries(theme.folderNames)) {
  const lower = name.toLowerCase();
  if (!lower.includes("/") && folders.get(bare(lower)) !== icon) folders.set(lower, icon);
}

const DEFAULTS = ["file", "folder", "folder-open", "image", "audio", "video", "font", "zip"];
const used = new Set([...DEFAULTS, ...extensions.values(), ...names.values(), ...folders.values()]);
for (const icon of folders.values()) used.add(theme.folderNamesExpanded[Object.keys(theme.folderNames).find((name) => theme.folderNames[name] === icon)] ?? `${icon}-open`);
const light = [...used].filter((icon) => has(`${icon}_light`)).sort();
for (const icon of light) used.add(`${icon}_light`);
for (const icon of folders.values()) if (!has(`${icon}-open`)) throw new Error(`${icon} has no open folder.`);

await rm(icons, { recursive: true, force: true });
await mkdir(icons, { recursive: true });
let bytes = 0;
for (const icon of used) {
  if (!/^[a-z0-9_.-]+$/i.test(icon)) throw new Error(`An icon's name isn't one we can serve: ${icon}`);
  const svg = await readFile(join(from, "icons", basename(theme.iconDefinitions[icon].iconPath)), "utf8");
  // They're served from the app's own address, so a picture is all they may be.
  if (/<script|\son\w+\s*=|<foreignObject|<image|<!DOCTYPE|<!ENTITY|@import|javascript:|href\s*=\s*["'](?!#)/i.test(svg)) throw new Error(`${icon}.svg is more than a picture.`);
  bytes += svg.length;
  await writeFile(join(icons, `${icon}.svg`), svg.trim() + "\n");
}
await writeFile(join(icons, "LICENSE"), `Material Icon Theme ${version}\nhttps://github.com/material-extensions/vscode-material-icon-theme\n\n${(await readFile(join(from, "LICENSE"), "utf8")).trim()}\n`);

/** "icon/name/name", a line for each icon: names can't have a slash, and this is a third of the size of an object. */
const lines = (map) => {
  const by = new Map();
  for (const [name, icon] of [...map].sort(([a], [b]) => (a < b ? -1 : 1))) by.set(icon, [...(by.get(icon) ?? []), name]);
  return [...by].sort(([a], [b]) => (a < b ? -1 : 1)).map(([icon, list]) => `  ${JSON.stringify([icon, ...list].join("/"))},`).join("\n");
};
await writeFile(
  join(web, "components/room/file-icons.generated.ts"),
  `/** Which icon a file or a folder has, by name, from the Material Icon Theme ${version}. Made by scripts/file-icons.mjs: change that, not this. */

/** "icon/name/name…": whole file names, in lower case. */
export const FILE_NAMES: string[] = [
${lines(names)}
];

/** Endings without their first dot, longer ones too ("test.ts"). */
export const FILE_EXTENSIONS: string[] = [
${lines(extensions)}
];

/** Folder names, without the dots and underscores around them. Each has an "-open" icon too. */
export const FOLDER_NAMES: string[] = [
${lines(folders)}
];

/** Icons with another drawing for a light background, named "<icon>_light". */
export const LIGHT_ICONS: string[] = ${JSON.stringify(light)};
`,
);
console.log(`${used.size} icons (${Math.round(bytes / 1024)} KB) from Material Icon Theme ${version}: ${names.size} names, ${extensions.size} endings, ${folders.size} folders, ${light.length} with a light one`);
