/**
 * How a room runs a file, whatever it's written in: the room's own command for it (room.json's "run"), a language the
 * sandbox knows (run.ts), or the program its first line names (#!). Null when none of them says, and the web asks.
 */
import type { RoomConfig } from "./room-config.js";
import { runnableLanguage, type RunnableLanguage } from "./run.js";

export type HowToRun =
  | { kind: "own"; command: string }
  | ({ kind: "language" } & RunnableLanguage)
  | { kind: "shebang"; program: string; args: string[] };

const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** The name room.json's "run" uses for files like this one: its extension (".jl"), or its whole name (Makefile). */
export function runKeyFor(path: string): string {
  const name = nameOf(path);
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot).toLowerCase() : name;
}

/** The program a script's first line names: "#!/usr/bin/env -S deno run" is deno, with "run". Only plain words: it goes into a command. */
export function shebangOf(text: string): { program: string; args: string[] } | null {
  const line = /^#!\s*([^\r\n]{1,200})/.exec(text)?.[1]?.trim();
  if (!line) return null;
  let words = line.split(/\s+/);
  if (nameOf(words[0]!) === "env") words = words.slice(1).filter((word, index) => !(index === 0 && word === "-S"));
  if (words.length === 0 || !words.every((word) => /^[\w@%+=:,./-]+$/.test(word))) return null;
  // Where it's kept differs between computers; its name is what's found on the PATH.
  const program = nameOf(words[0]!);
  return /^\w/.test(program) ? { program, args: words.slice(1) } : null;
}

export function howToRun(path: string, config: Pick<RoomConfig, "run"> | null = null, text = ""): HowToRun | null {
  const own = config?.run;
  // The most exact wins: this file, then its name, then its extension.
  const command = own && [path, nameOf(path), runKeyFor(path)].map((key) => (Object.hasOwn(own, key) ? own[key] : undefined)).find(Boolean);
  if (command) return { kind: "own", command };
  const language = runnableLanguage(path);
  if (language) return { kind: "language", ...language };
  const shebang = shebangOf(text);
  return shebang && { kind: "shebang", ...shebang };
}
