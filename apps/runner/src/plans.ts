import { howToRun, type RoomConfig } from "@codechatter/contracts";

/**
 * How to run a file. `script` is POSIX sh that receives the workspace-relative
 * path as "$1", so the path is never pasted into the command text (a file
 * called `a; rm -rf ~.py` is just an odd name). `display` is what the output
 * header shows.
 */
export type RunPlan = { display: string; script: string };

/**
 * Confines a command to the workspace with Landlock (sandbox/image/cc-jail.c).
 * It execs the command, so the PID a run records is still the program's.
 */
export const JAIL = "/usr/local/bin/cc-jail";

/**
 * One language, shared by Run and the judge. `build` (compiled languages) and
 * `run` are sh that get the file's path as "$1"; `out` is where a build writes:
 * /tmp is per container and never the room's files. A language some images don't
 * have names its `tool`, and the conda-forge `from` it comes in: the first run in
 * a room without it gets it there (sandbox/image/cc-tool), or says why it can't.
 */
type Recipe = {
  display: (path: string) => string;
  build?: (out: string) => string;
  run: (out: string) => string;
  tool?: string;
  from?: string;
};

const binary = (out: string) => out;

const RECIPES: Record<string, Recipe> = {
  python: { display: (p) => `python3 ${p}`, run: () => 'python3 -u "$1"' },
  javascript: { display: (p) => `node ${p}`, run: () => 'node "$1"' },
  // Node 24 runs TypeScript directly; transform-types adds enums and namespaces.
  typescript: { display: (p) => `node ${p}`, run: () => 'node --experimental-transform-types --disable-warning=ExperimentalWarning "$1"' },
  c: { display: (p) => `gcc ${p} && ./a.out`, build: (o) => `gcc -std=c17 -O2 -Wall -o ${o} "$1" -lm`, run: binary },
  cpp: { display: (p) => `g++ ${p} && ./a.out`, build: (o) => `g++ -std=c++20 -O2 -Wall -o ${o} "$1"`, run: binary },
  java: { display: (p) => `java ${p}`, run: () => 'java "$1"' },
  shell: { display: (p) => `bash ${p}`, run: () => 'bash "$1"' },

  // In the full image (pnpm sandbox:build:full); a room on the base image gets the ones with `from` when it needs them.
  go: { tool: "go", from: "go", display: (p) => `go run ${p}`, build: (o) => `GOTOOLCHAIN=local GOPROXY=off go build -o ${o} "$1"`, run: binary },
  rust: { tool: "rustc", from: "rust", display: (p) => `rustc ${p}`, build: (o) => `rustc -O -o ${o} "$1"`, run: binary },
  ruby: { tool: "ruby", from: "ruby", display: (p) => `ruby ${p}`, run: () => 'ruby "$1"' },
  php: { tool: "php", from: "php", display: (p) => `php ${p}`, run: () => 'php "$1"' },
  perl: { tool: "perl", from: "perl", display: (p) => `perl ${p}`, run: () => 'perl "$1"' },
  lua: { tool: "lua5.4", display: (p) => `lua ${p}`, run: () => 'lua5.4 "$1"' },
  r: { tool: "Rscript", from: "r-base", display: (p) => `Rscript ${p}`, run: () => 'Rscript "$1"' },
  kotlin: { tool: "kotlinc", from: "kotlin", display: (p) => `kotlinc ${p}`, build: (o) => `kotlinc -nowarn "$1" -include-runtime -d ${o}.jar`, run: (o) => `java -jar ${o}.jar` },
  csharp: { tool: "mcs", display: (p) => `mcs ${p} && mono`, build: (o) => `mcs -out:${o}.exe "$1"`, run: (o) => `mono ${o}.exe` },
  haskell: { tool: "ghc", from: "ghc", display: (p) => `ghc ${p}`, build: (o) => `ghc -v0 -O1 -outputdir ${o}.d -o ${o} "$1"`, run: binary },
  ocaml: { tool: "ocaml", from: "ocaml", display: (p) => `ocaml ${p}`, run: () => 'ocaml "$1"' },
  elixir: { tool: "elixir", from: "elixir", display: (p) => `elixir ${p}`, run: () => 'elixir "$1"' },
  racket: { tool: "racket", display: (p) => `racket ${p}`, run: () => 'racket "$1"' },
  clojure: { tool: "clojure", from: "clojure", display: (p) => `clojure ${p}`, run: () => 'clojure "$1"' },
  groovy: { tool: "groovy", from: "groovy", display: (p) => `groovy ${p}`, run: () => 'groovy "$1"' },
  // Module and object files would otherwise land next to the source, in the room.
  fortran: { tool: "gfortran", from: "gfortran", display: (p) => `gfortran ${p}`, build: (o) => `mkdir -p ${o}.d && gfortran -O2 -J ${o}.d -o ${o} "$1"`, run: binary },
  pascal: { tool: "fpc", display: (p) => `fpc ${p}`, build: (o) => `mkdir -p ${o}.d && fpc -O2 -ve -FU${o}.d -o${o} "$1" >/dev/null`, run: binary },
  ada: { tool: "gnatmake", display: (p) => `gnatmake ${p}`, build: (o) => `mkdir -p ${o}.d && gnatmake -q -D ${o}.d -o ${o} "$1"`, run: binary },
  cobol: { tool: "cobc", from: "gnucobol", display: (p) => `cobc ${p}`, build: (o) => `cobc -x -free -o ${o} "$1"`, run: binary },
  d: { tool: "gdc", display: (p) => `gdc ${p}`, build: (o) => `gdc -O2 -o ${o} "$1"`, run: binary },
  crystal: { tool: "crystal", display: (p) => `crystal build ${p}`, build: (o) => `crystal build --no-color -o ${o} "$1"`, run: binary },
  // Prolog programs define main/0, which runs; then the interpreter quits.
  prolog: { tool: "swipl", from: "swi-prolog", display: (p) => `swipl ${p}`, run: () => 'swipl -q -g main -t halt "$1"' },
  sql: { tool: "sqlite3", from: "sqlite", display: (p) => `sqlite3 < ${p}`, run: () => 'sqlite3 -bail -box :memory: < "$1"' },
  // From conda-forge, the first time a room runs one.
  julia: { tool: "julia", from: "julia", display: (p) => `julia ${p}`, run: () => 'julia "$1"' },
  zig: { tool: "zig", from: "zig", display: (p) => `zig run ${p}`, build: (o) => `zig build-exe -O ReleaseSafe --cache-dir ${o}.d --global-cache-dir /tmp/zig-cache -femit-bin=${o} "$1"`, run: binary },
  nim: { tool: "nim", from: "nim", display: (p) => `nim r ${p}`, build: (o) => `nim c --hints:off --verbosity:0 --nimcache:${o}.d -o:${o} "$1"`, run: binary },
  dart: { tool: "dart", from: "dart-sdk", display: (p) => `dart run ${p}`, run: () => 'dart run "$1"' },
  fsharp: { tool: "dotnet", from: "dotnet-sdk", display: (p) => `dotnet fsi ${p}`, run: () => 'env DOTNET_CLI_TELEMETRY_OPTOUT=1 DOTNET_NOLOGO=1 dotnet fsi "$1"' },
  // As a script; escript skips the first line, so a file that starts with its code needs the line escript writes.
  erlang: { tool: "escript", from: "erlang", display: (p) => `escript ${p}`, run: () => 'escript "$1"' },
  lisp: { tool: "sbcl", from: "sbcl", display: (p) => `sbcl --script ${p}`, run: () => 'sbcl --script "$1"' },
  scheme: { tool: "guile", from: "guile", display: (p) => `guile ${p}`, run: () => 'guile --no-auto-compile "$1"' },
  janet: { tool: "janet", from: "janet", display: (p) => `janet ${p}`, run: () => 'janet "$1"' },
  octave: { tool: "octave", from: "octave", display: (p) => `octave ${p}`, run: () => 'octave --no-gui --quiet "$1"' },
  lean: { tool: "lean", from: "lean4", display: (p) => `lean --run ${p}`, run: () => 'lean --run "$1"' },
  tcl: { tool: "tclsh", from: "tcl", display: (p) => `tclsh ${p}`, run: () => 'tclsh "$1"' },
  awk: { tool: "gawk", from: "gawk", display: (p) => `awk -f ${p}`, run: () => 'gawk -f "$1"' },
  powershell: { tool: "pwsh", from: "powershell", display: (p) => `pwsh ${p}`, run: () => 'pwsh -NoLogo -NonInteractive -File "$1"' },
  nushell: { tool: "nu", from: "nushell", display: (p) => `nu ${p}`, run: () => 'nu "$1"' },
  fish: { tool: "fish", from: "fish", display: (p) => `fish ${p}`, run: () => 'fish "$1"' },

  asm: { tool: "nasm", from: "nasm", display: (p) => `nasm ${p} && ld`, build: (o) => `nasm -f elf64 -o ${o}.o "$1" && ld -o ${o} ${o}.o`, run: binary },
};

/** The run plans' languages, for tests and the docs. */
export const LANGUAGES = Object.keys(RECIPES);

/** Tools a room got for itself (cc-tool) come before the image's, in what people run. */
export const ROOM_TOOLS_PATH = 'PATH="$HOME/.cc-tools/bin:$PATH"; export PATH; ';

/** What a room says about running files: its room.json, the file's text (for its #! line), and the settings in its .env. */
export type RunContext = { config?: Pick<RoomConfig, "run" | "tools"> | null; text?: string; env?: ReadonlyArray<{ name: string; value: string }> };

/** One argument of a command can be 128 KB. */
const MOST_ENV = 100_000;
/** What the sandbox only fills in so that SDKs start (sandbox.ts): a room's own value is better. */
const FILLED_IN = new Set(["OPENAI_API_KEY"]);

/** The room's .env for a program, before its command. As with dotenv, what the sandbox sets already stays: PATH, and the room's databases. */
export function giveEnv(env: RunContext["env"] = []): string {
  let script = "";
  for (const { name, value } of env) {
    const set = `${FILLED_IN.has(name) ? "" : `[ -n "\${${name}+x}" ] || `}export ${name}=${quote(value.replace(/\0/g, ""))}; `;
    if (script.length + set.length <= MOST_ENV) script += set;
  }
  return script;
}

type Steps = { display: string; check?: string; build?: string; run: string; own?: boolean };

/** A file's steps, whatever says how to run it (contracts' how-to-run.ts). `out` is where a build writes. */
function stepsFor(path: string, out: string, context: RunContext): Steps | null {
  const how = howToRun(path, context.config, context.text);
  if (!how) return null;
  if (how.kind === "language") {
    const recipe = RECIPES[how.language];
    if (!recipe) return null;
    return { display: recipe.display(path), check: toolCheck(recipe, how.label), build: recipe.build?.(out), run: `exec ${recipe.run(out)}` };
  }
  if (how.kind === "shebang") {
    const known = Object.values(RECIPES).find((recipe) => recipe.tool === how.program) ?? { tool: how.program };
    const words = [how.program, ...how.args].map(quote).join(" ");
    return { display: [how.program, ...how.args, path].join(" "), check: toolCheck({ from: how.program, ...known }, how.program), run: `exec ${words} "$1"` };
  }
  // The room's own command, with the file as an argument: its name is never part of the command.
  const filled = how.command.replace(/(["']?)\{(file|name)\}\1/g, (_, _quote, what) => (what === "file" ? '"$1"' : '"${1%.*}"'));
  const tools = context.config?.tools ?? [];
  return {
    display: how.command.replace(/\{file\}/g, () => path).replace(/\{name\}/g, () => path.replace(/\.[^./]*$/, "")),
    ...(tools.length > 0 && { check: addTools(tools) }),
    run: filled,
    own: true,
  };
}

/** room.json's "tools", got before what needs them. */
export const addTools = (tools: readonly string[]) => `cc-tool add ${tools.map(quote).join(" ")}`;

/** A word for sh, single-quoted. */
export function quote(text: string): string {
  return `'${text.replace(/'/g, `'\\''`)}'`;
}

/** Gets a language this sandbox doesn't have, or fails with a plain explanation. */
function toolCheck({ tool, from }: Pick<Recipe, "tool" | "from">, label: string): string | undefined {
  if (!tool) return undefined;
  if (from) return `{ command -v ${quote(tool)} >/dev/null 2>&1 || cc-tool need ${[label, tool, from].map(quote).join(" ")}; }`;
  const message = `${label} needs the full sandbox image. Whoever runs this server can build it (pnpm sandbox:build:full) and set SANDBOX_IMAGE=codechatter-sandbox:full.`;
  return `{ command -v ${quote(tool)} >/dev/null 2>&1 || { printf '%s\\n' ${quote(message)} >&2; exit 127; }; }`;
}

export function planFor(path: string, context: RunContext = {}): RunPlan | null {
  const steps = stepsFor(path, "/tmp/cc-prog", context);
  if (!steps) return null;
  return { display: steps.display, script: giveEnv(context.env) + [steps.check, steps.build, steps.run].filter(Boolean).join(" && ") };
}

/**
 * The judge's steps for a file: `build` once (the tool check, then compiling),
 * `run` once per test. Its binary is separate from Run's, so judging while a
 * program runs doesn't replace the program.
 */
export function judgeStepsFor(path: string, context: RunContext = {}): { build?: string; run: string; env?: string } | null {
  const steps = stepsFor(path, "/tmp/cc-judge", context);
  if (!steps) return null;
  const build = [steps.check, steps.build].filter(Boolean).join(" && ");
  // A room's own command may be several, so a shell of its own keeps the time limit on all of them.
  const run = steps.own ? `sh -c ${quote(steps.run)} cc-judge "$1"` : steps.run.replace(/^exec /, "");
  return { ...(build && { build }), run, ...(context.env?.length && { env: giveEnv(context.env) }) };
}

/**
 * The full command for docker exec. The shell records its PID (the program
 * keeps it after `exec`), so Stop can end the whole process group, and sets a
 * group-writable umask so the sync agent can update files the program creates.
 */
export function commandFor(plan: RunPlan, path: string, runId: string): string[] {
  return [JAIL, "sh", "-c", `umask 002; ${ROOM_TOOLS_PATH}echo $$ > /tmp/cc-run-${runId}.pid; ${plan.script}`, "cc-run", path];
}
