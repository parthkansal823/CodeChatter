import { z } from "zod";

import { RoomCode } from "./rooms.js";

/**
 * Running code in the room's sandbox (apps/runner). One run at a time per
 * room, shared: everyone sees the same output, and starting a new run stops
 * the current one, like pressing Run again in an IDE.
 */

export type RunnableLanguage = { language: string; label: string };

const lang = (language: string, label: string): RunnableLanguage => ({ language, label });

// What the sandbox can run, by file extension (commands: apps/runner/src/plans.ts).
// The base image has the first group and the full image (pnpm sandbox:build:full) the second; a room gets the
// third, and what its image lacks, from conda-forge when it first needs it. Any other file runs by its #! line or
// the room's own command: see how-to-run.ts.
const RUNNABLE: Record<string, RunnableLanguage> = {
  py: lang("python", "Python"),
  js: lang("javascript", "Node.js"),
  mjs: lang("javascript", "Node.js"),
  cjs: lang("javascript", "Node.js"),
  ts: lang("typescript", "TypeScript"),
  mts: lang("typescript", "TypeScript"),
  c: lang("c", "C"),
  cpp: lang("cpp", "C++"),
  cc: lang("cpp", "C++"),
  cxx: lang("cpp", "C++"),
  java: lang("java", "Java"),
  sh: lang("shell", "Bash"),

  go: lang("go", "Go"),
  rs: lang("rust", "Rust"),
  rb: lang("ruby", "Ruby"),
  php: lang("php", "PHP"),
  pl: lang("perl", "Perl"),
  lua: lang("lua", "Lua"),
  r: lang("r", "R"),
  kt: lang("kotlin", "Kotlin"),
  cs: lang("csharp", "C#"),
  hs: lang("haskell", "Haskell"),
  ml: lang("ocaml", "OCaml"),
  ex: lang("elixir", "Elixir"),
  exs: lang("elixir", "Elixir"),
  rkt: lang("racket", "Racket"),
  clj: lang("clojure", "Clojure"),
  groovy: lang("groovy", "Groovy"),
  f90: lang("fortran", "Fortran"),
  f95: lang("fortran", "Fortran"),
  f03: lang("fortran", "Fortran"),
  pas: lang("pascal", "Pascal"),
  adb: lang("ada", "Ada"),
  cob: lang("cobol", "COBOL"),
  cbl: lang("cobol", "COBOL"),
  d: lang("d", "D"),
  cr: lang("crystal", "Crystal"),
  // .pl is Perl's; Prolog files use .pro here.
  pro: lang("prolog", "Prolog"),
  sql: lang("sql", "SQL (SQLite)"),
  asm: lang("asm", "Assembly (NASM)"),

  jl: lang("julia", "Julia"),
  zig: lang("zig", "Zig"),
  nim: lang("nim", "Nim"),
  dart: lang("dart", "Dart"),
  fsx: lang("fsharp", "F#"),
  erl: lang("erlang", "Erlang"),
  escript: lang("erlang", "Erlang"),
  lisp: lang("lisp", "Common Lisp"),
  cl: lang("lisp", "Common Lisp"),
  scm: lang("scheme", "Scheme"),
  janet: lang("janet", "Janet"),
  // .m is Octave's and MATLAB's here, not Objective-C's.
  m: lang("octave", "Octave"),
  lean: lang("lean", "Lean"),
  tcl: lang("tcl", "Tcl"),
  awk: lang("awk", "AWK"),
  ps1: lang("powershell", "PowerShell"),
  nu: lang("nushell", "Nushell"),
  fish: lang("fish", "fish"),
};

/** Every language Run knows, by name ("Python", "Go", …), for messages. */
export const runnableLabels: string[] = [...new Set(Object.values(RUNNABLE).map((l) => l.label))];

export function runnableLanguage(path: string): RunnableLanguage | null {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return null;
  return RUNNABLE[name.slice(dot + 1).toLowerCase()] ?? null;
}

// What people call languages in a code block, where that isn't an extension or the language's own name.
const CALLED: Record<string, string> = { golang: "go", "c++": "cpp", "c#": "cs", "f#": "fsx", node: "js", nodejs: "js", bash: "sh", zsh: "sh", python3: "py", sqlite: "sql", nasm: "asm", assembly: "asm", matlab: "m", pwsh: "ps1", sbcl: "lisp", guile: "scm" };

/** How to run a code block that says it's in this language ("python", "py", "C++"), or null: its file's extension, and the language. */
export function blockLanguage(name: string | null | undefined): (RunnableLanguage & { extension: string }) | null {
  const said = name?.trim().split(/\s/)[0]?.toLowerCase() ?? "";
  const extension =
    [said, CALLED[said]].find((one) => one && Object.hasOwn(RUNNABLE, one)) ?? Object.keys(RUNNABLE).find((one) => RUNNABLE[one]!.language === said);
  return extension ? { extension, ...RUNNABLE[extension]! } : null;
}

/** Workspace-relative path: no leading slash, no "..", no empty segments. */
export const WorkspacePath = z
  .string()
  .min(1)
  .max(1024)
  .refine((p) => !p.startsWith("/") && p.split("/").every((s) => s !== "" && s !== "." && s !== ".."), "Invalid path.");

/** A code block on one of the room's Docs pages. Only which one: the code is read from the page itself, so nobody runs what others can't see. */
export const RunBlock = z.object({ page: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/), id: z.string().min(1).max(100) });
export type RunBlock = z.infer<typeof RunBlock>;

/** The most code Run takes from a page. */
export const RUN_BLOCK_MAX_BYTES = 100 * 1024;

const runStart = z.object({
  path: WorkspacePath.optional(),
  block: RunBlock.optional(),
  /** The caller's Yjs state vector (base64) of the document with the code. The sandbox waits until it has every edit in it, so a run never uses stale code. */
  stateVector: z.string().max(200_000).default(""),
});
const oneThing = (input: { path?: unknown; block?: unknown }) => (input.path === undefined) !== (input.block === undefined);
const ONE_THING = "Run a file or a block of a page.";

/** What the runner takes: the room is in its address. */
export const RunnerRunInput = runStart.refine(oneThing, ONE_THING);
export type RunnerRunInput = z.infer<typeof RunnerRunInput>;
export const RunStartInput = runStart.extend({ roomId: RoomCode }).refine(oneThing, ONE_THING);
export type RunStartInput = z.input<typeof RunStartInput>;

export const RunStopInput = z.object({ roomId: RoomCode });

export const RunInput = z.object({
  roomId: RoomCode,
  runId: z.string().min(1).max(64),
  data: z.string().min(1).max(4096),
});
export type RunInput = z.infer<typeof RunInput>;

export type RunInfo = {
  id: string;
  roomId: string;
  /** The room's file that ran. For a block of a page, only the name its code was given. */
  path: string;
  /** Set when it was a code block on a page. */
  block?: RunBlock;
  /** What ran, as shown in the output header, e.g. "python3 main.py". */
  command: string;
  startedBy: { id: string; name: string };
  startedAt: string;
};

/** In a run's output when it went ahead before the newest edits reached the sandbox: what it did may be of an older version. */
export const RUN_WITH_OLDER_FILES = "Some of your latest edits hadn't reached the server; running what it has.";

export type RunExitReason = "exit" | "stopped" | "timeout" | "output-limit" | "reset" | "error";

export type RunExit = {
  runId: string;
  code: number | null;
  reason: RunExitReason;
  durationMs: number;
  message?: string;
};

/** Current state for someone who opens the room mid-run (or after it). */
export type RunSnapshot = { run: RunInfo | null; output: string; exit: RunExit | null };

/** Newline-delimited JSON the runner streams back for one run (apps/runner → apps/api). */
export type RunnerEvent =
  | { type: "started"; run: RunInfo }
  | { type: "output"; runId: string; data: string }
  | { type: "exit"; exit: RunExit }
  | { type: "error"; message: string };

/**
 * Test cases for a file (competitive programming): run the program once per
 * case with the case's input, compare with the expected output.
 */
export const JudgeCase = z.object({
  input: z.string().max(256 * 1024),
  /** Missing = just show the output (custom input). */
  expected: z.string().max(256 * 1024).optional(),
});
export type JudgeCase = z.infer<typeof JudgeCase>;

export const JudgeInput = z.object({
  path: WorkspacePath,
  stateVector: z.string().max(200_000).default(""),
  cases: z.array(JudgeCase).min(1).max(30),
  timeLimitMs: z.number().int().min(500).max(20_000).default(2000),
});
export type JudgeInput = z.infer<typeof JudgeInput>;

/**
 * What the runner takes from the API. `isolated` runs the tests in a throwaway container
 * (judge-box.ts), for inputs the room mustn't see. Only the API can ask for it: the
 * browser's route takes JudgeInput, without this field.
 */
export const JudgeRunnerInput = JudgeInput.extend({ isolated: z.boolean().default(false) });
export type JudgeRunnerInput = z.input<typeof JudgeRunnerInput>;

export type JudgeVerdict = "passed" | "failed" | "error" | "timeout" | "ran";

/** Newline-delimited JSON streamed while tests run. */
export type JudgeEvent =
  | { type: "compiling" }
  | { type: "compile-error"; output: string }
  | { type: "case"; index: number; verdict: JudgeVerdict; stdout: string; stderr: string; exitCode: number | null; timeMs: number }
  | { type: "done"; passed: number; total: number }
  | { type: "error"; message: string };

/**
 * Terminal WebSocket (/ws/terminal?room=ID&n=1). Output arrives as binary
 * frames; everything else is small JSON text frames.
 */
export type TerminalClientMessage = { t: "in"; d: string } | { t: "resize"; cols: number; rows: number };
export type TerminalServerMessage = { t: "status"; state: "starting" | "ready" | "reset" | "closed"; message?: string };
