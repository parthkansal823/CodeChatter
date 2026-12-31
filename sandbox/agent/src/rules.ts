/**
 * What stays in the sandbox and never syncs back into the room: installed
 * dependencies, caches and build output. Also never deleted by "reconcile",
 * so `npm install` or a virtualenv survives a restart of the container.
 */
const IGNORED_DIRS = new Set([
  "node_modules",
  ".git",
  "__pycache__",
  ".venv",
  "venv",
  ".mypy_cache",
  ".pytest_cache",
  ".ruff_cache",
  ".next",
  // What the frameworks generate when their dev servers start (the templates' among them).
  ".svelte-kit",
  ".nuxt",
  ".output",
  ".angular",
  ".astro",
  ".turbo",
  ".vercel",
  ".cache",
  ".npm",
  ".gradle",
  "dist",
  "build",
  "target",
  ".parcel-cache",
  ".docusaurus",
  // What other languages' tools build and fetch: .NET's, Dart's, Elixir's, Zig's, Ruby's, Haskell's, Nim's, Scala's.
  "obj",
  ".dart_tool",
  "_build",
  ".zig-cache",
  "zig-cache",
  "zig-out",
  ".bundle",
  ".stack-work",
  "nimcache",
  ".bsp",
  // An Android build's C++ and Kotlin parts, and what Expo notes about its last start.
  ".cxx",
  ".kotlin",
  ".expo",
  // Composer's packages (and Go's, vendored).
  "vendor",
]);

// The last is what Flutter notes about an app's plugins at every start, with this sandbox's own paths in it.
const IGNORED_SUFFIXES = [".pyc", ".class", ".o", ".so", ".swp", ".flutter-plugins-dependencies"];

/** Our own temp files for atomic writes. */
export const TEMP_PREFIX = ".cc-tmp-";

/** Largest text file that syncs from the sandbox back into the room; bigger ones stay in the sandbox. */
export const SYNC_MAX_BYTES = 256 * 1024;

/**
 * Largest binary file (an image a program drew, a zip) that syncs back; it travels to the
 * runner as base64 and is stored in the room's object store. Same as contracts'
 * SANDBOX_BLOB_MAX_BYTES (kept here so the agent's bundle doesn't pull in zod).
 */
export const BLOB_SYNC_MAX_BYTES = 5 * 1024 * 1024;

/** True if a workspace-relative path (or anything under it) should not sync. */
export function isIgnored(relPath: string): boolean {
  const parts = relPath.split("/");
  const name = parts.at(-1) ?? "";
  if (name.startsWith(TEMP_PREFIX)) return true;
  if (parts.some((part) => IGNORED_DIRS.has(part))) return true;
  return IGNORED_SUFFIXES.some((suffix) => name.endsWith(suffix));
}

export function isIgnoredDirName(name: string): boolean {
  return IGNORED_DIRS.has(name);
}

const utf8 = new TextDecoder("utf-8", { fatal: true });

/** The file as text, or null if it looks binary (NUL bytes or invalid UTF-8). */
export function asText(bytes: Uint8Array): string | null {
  if (bytes.subarray(0, 8192).includes(0)) return null;
  try {
    return utf8.decode(bytes);
  } catch {
    return null;
  }
}
