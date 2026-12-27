/**
 * "Move to .env": a key written in code goes to the room's .env, and the code reads it from there. Works out both edits, without touching
 * anything: what the setting is called, how this language reads one, and the line to add. Null where it can't be done safely.
 */
import { foldersUp, isSecretName, readEnv } from "@codechatter/contracts";

export type EnvMove = {
  /** The setting's name in .env. */
  name: string;
  /** In the code: the text from `start` to `end` becomes `text`. */
  start: number;
  end: number;
  text: string;
  /** A line the code needs first (`import os`), and where. */
  needs: { at: number; text: string } | null;
  /** The .env it goes to, and what to add at its end: nothing when the key is there already. */
  envPath: string;
  envAdd: string;
};

type Finding = { kind: string; start: number; end: number };

const extensionOf = (path: string) => /\.([A-Za-z0-9]+)$/.exec(path)?.[1]?.toLowerCase() ?? "";
const JS = new Set(["js", "mjs", "cjs", "jsx", "ts", "mts", "cts", "tsx"]);

/** How each language reads a setting. */
const READS: Record<string, (name: string) => string> = {
  ...Object.fromEntries([...JS].map((ext) => [ext, (name: string) => `process.env.${name}${/^[mc]?tsx?$/.test(ext) ? "!" : ""}`])),
  py: (name) => `os.environ["${name}"]`,
  rb: (name) => `ENV.fetch("${name}")`,
  php: (name) => `getenv("${name}")`,
  go: (name) => `os.Getenv("${name}")`,
  rs: (name) => `std::env::var("${name}").expect("${name} isn't set")`,
  java: (name) => `System.getenv("${name}")`,
  kt: (name) => `System.getenv("${name}")`,
  scala: (name) => `sys.env("${name}")`,
  cs: (name) => `Environment.GetEnvironmentVariable("${name}")`,
  c: (name) => `getenv("${name}")`,
  cpp: (name) => `std::getenv("${name}")`,
  lua: (name) => `os.getenv("${name}")`,
  ex: (name) => `System.fetch_env!("${name}")`,
  exs: (name) => `System.fetch_env!("${name}")`,
  r: (name) => `Sys.getenv("${name}")`,
  jl: (name) => `ENV["${name}"]`,
  pl: (name) => `$ENV{${name}}`,
  dart: (name) => `Platform.environment["${name}"]!`,
  sh: (name) => `"$${name}"`,
  bash: (name) => `"$${name}"`,
};

/** The whole string a secret is in, quotes and all, when it's plain text on one line. */
function literalAround(text: string, { start, end }: Finding, ext: string): { start: number; end: number; value: string } | null {
  const lineStart = text.lastIndexOf("\n", start - 1) + 1;
  const lineEnd = text.indexOf("\n", end) === -1 ? text.length : text.indexOf("\n", end);
  let open = start - 1;
  while (open >= lineStart && !/["'`]/.test(text[open]!)) open--;
  if (open < lineStart) return null;
  const close = text.indexOf(text[open]!, end);
  if (close === -1 || close >= lineEnd) return null;
  const value = text.slice(open + 1, close);
  // Something worked out as it runs, or written with escapes: what goes to .env wouldn't be the same.
  if (/\\|\$\{|#\{|\{\{/.test(value) || (text[open] === "`" && !JS.has(ext) && ext !== "go")) return null;
  if (/["'`]/.test(text[close + 1] ?? "") || /["'`]/.test(text[open - 1] ?? "")) return null; // """…"""
  const prefix = /(?<![A-Za-z0-9_])[A-Za-z@$]{1,2}$/.exec(text.slice(lineStart, open))?.[0] ?? "";
  if (prefix && !/^[ru]$/i.test(prefix)) return null; // f"…", b"…", $"…"
  return { start: open - prefix.length, end: close + 1, value };
}

const upperSnake = (name: string) =>
  name
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/([A-Z])([A-Z][a-z])/g, "$1_$2")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toUpperCase();

/** "GitHub token" is GITHUB_TOKEN: a name of a service isn't split at its capitals. */
const kindName = (kind: string) => kind.replace(/[^A-Za-z0-9]+/g, "_").toUpperCase();

/** Names that say it's a key but not whose. */
const VAGUE = /^(?:X_)?(?:(?:API|ACCESS|AUTH|SECRET|PRIVATE)_)?(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|PWD)$/;

/** What to call it: after what the code calls it, or after what kind of key it is. */
function nameFor(before: string, kind: string, value: string): string {
  const said = /([A-Za-z_$][\w$-]*)["'`]?\]?\s*(?::\s*[\w<>[\]|&?. ]+?)?\s*(?:=>|:=|=|:)\s*$/.exec(before)?.[1];
  const own = said ? upperSnake(said) : "";
  if (own && isSecretName(own) && !(VAGUE.test(own) && kind !== "Hard-coded secret")) return own;
  if (/^[a-z][a-z0-9+]*:\/\//i.test(value)) return /webhook/i.test(kind) ? `${kindName(kind)}_URL` : own.endsWith("_URL") || own.endsWith("_URI") ? own : "DATABASE_URL";
  return kind === "Hard-coded secret" ? own || "SECRET" : kindName(kind);
}

/** As a line of .env: quoted when it has to be. */
function envLine(name: string, value: string): string {
  if (/^[\w./:@%+,=~?&-]+$/.test(value)) return `${name}=${value}`;
  return `${name}=${value.includes("'") ? `"${value.replace(/(["\\])/g, "\\$1")}"` : `'${value}'`}`;
}

/** Code that goes to the page's visitors, where a key can't be kept whatever it's read from. */
export function runsInBrowser(path: string, text: string, exists: (path: string) => boolean): boolean {
  const ext = extensionOf(path);
  if (["html", "htm", "vue", "svelte"].includes(ext)) return true;
  if (!JS.has(ext)) return false;
  if (/^\s*(?:\/\/[^\n]*\n\s*|\/\*[\s\S]*?\*\/\s*)*["']use client["']/.test(text)) return true;
  if (/(?:^|\/)(?:server|api|backend|scripts)\//.test(path) || /(?:^|\/)[\w.-]*(?:config|server|\.test|\.spec)\.[mc]?[jt]sx?$/.test(path)) return false;
  return foldersUp(path).some((folder) => ["vite.config.ts", "vite.config.js", "vite.config.mjs", "angular.json"].some((name) => exists(`${folder}${name}`)));
}

/** What a language needs before it can read a setting, if the file doesn't have it. */
function neededFirst(text: string, ext: string): EnvMove["needs"] {
  if (ext === "py") {
    if (/^[ \t]*(?:import[^\n]*\bos\b(?!\.)|from os import environ)/m.test(text)) return null;
    const first = /^(?:import|from(?! __future__)) /m.exec(text);
    // No imports yet: under the comments, the docstring and `from __future__` at the top.
    const top = /^(?:[ \t]*(?:#[^\n]*)?\n|(?:"""[\s\S]*?"""|'''[\s\S]*?''')[ \t]*\n|from __future__[^\n]*\n)*/.exec(text)![0];
    return { at: first ? first.index : top.length, text: "import os\n" };
  }
  if (ext === "go") {
    if (/^\s*(?:import\s+)?"os"\s*$/m.test(text)) return null;
    const group = /^import \(\r?\n/m.exec(text);
    if (group) return { at: group.index + group[0].length, text: '\t"os"\n' };
    const named = /^package [^\n]*\n/m.exec(text);
    return named ? { at: named.index + named[0].length, text: '\nimport "os"\n' } : null;
  }
  if (ext === "c" || ext === "cpp") {
    const header = ext === "c" ? "<stdlib.h>" : "<cstdlib>";
    return text.includes(header) || text.includes("<stdlib.h>") ? null : { at: 0, text: `#include ${header}\n` };
  }
  if (ext === "dart") return text.includes("dart:io") ? null : { at: 0, text: "import 'dart:io';\n" };
  return null;
}

/** `readFile` gives a room file's text, or null when there's no such file. */
export function moveToEnv(path: string, text: string, finding: Finding, readFile: (path: string) => string | null): EnvMove | null {
  const ext = extensionOf(path);
  const read = READS[ext];
  if (!read || finding.kind === "Private key" || runsInBrowser(path, text, (one) => readFile(one) !== null)) return null;
  const literal = literalAround(text, finding, ext);
  if (!literal || !literal.value.trim()) return null;
  const before = text.slice(text.lastIndexOf("\n", literal.start - 1) + 1, literal.start);
  // A key in a setting's place, as `{"token": …}` in Python is fine; a dictionary's key isn't a value.
  if (/^\s*:(?!:)/.test(text.slice(literal.end)) && /[{,]\s*$/.test(before)) return null;

  const envPath = `${foldersUp(path).find((folder) => readFile(`${folder}.env`) !== null) ?? ""}.env`;
  const env = readFile(envPath) ?? "";
  const kept = readEnv(env);
  let name = kept.find((setting) => setting.value === literal.value)?.name ?? "";
  let envAdd = "";
  if (!name) {
    const wanted = nameFor(before, finding.kind, literal.value);
    name = wanted;
    for (let n = 2; kept.some((setting) => setting.name === name); n++) name = `${wanted}_${n}`;
    envAdd = `${env && !env.endsWith("\n") ? "\n" : ""}${envLine(name, literal.value)}\n`;
  }
  // <Map apiKey="…"> takes an expression in braces.
  const attribute = /x$/.test(ext) && JS.has(ext) && /<[A-Za-z][^<>]*\s[\w-]+=$/.test(before);
  return { name, start: literal.start, end: literal.end, text: attribute ? `{${read(name)}}` : read(name), needs: neededFirst(text, ext), envPath, envAdd };
}

/** How a line says "this isn't a secret" (the scans leave such a line alone), in the file's own kind of comment; null where there's none. */
export function allowComment(path: string): string | null {
  const ext = extensionOf(path);
  if (/^(?:json|csv|txt|md|ipynb)$/.test(ext) || !ext) return null;
  if (/^(?:html?|xml|svg|vue|svelte)$/.test(ext)) return " <!-- gitleaks:allow -->";
  if (ext === "css") return " /* gitleaks:allow */";
  if (/^(?:sql|lua|hs)$/.test(ext)) return " -- gitleaks:allow";
  return /^(?:py|rb|sh|bash|zsh|fish|ya?ml|toml|ini|cfg|conf|properties|r|jl|pl|ex|exs|tf|tfvars|nix)$/.test(ext) ? "  # gitleaks:allow" : " // gitleaks:allow";
}
