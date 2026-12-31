/**
 * No AI is shown a key or a password. Whatever is about to leave for a model, or for someone's own agent, comes through here first: what
 * looks like a secret, and every value in the room's own .env files (secret-shield.service.ts reads them), is swapped for a mark such as
 * HIDDEN_SECRET_3F9A21BC. The model works with the marks, and they're put back only where the secret already was. A provider takes only what has
 * been through here (`Shielded`), so a new way to ask the AI that forgets to doesn't compile.
 */
import { createHmac } from "node:crypto";

import { HIDDEN_PREFIX, isPrivateFile, isTellingSecret, REMOVED_SECRET, secretPlaces, swapSecrets, TooMuchToLookThrough, type AiRestored, type KnownSecrets, type SecretPlace } from "@codechatter/contracts";
import { PayloadTooLargeException } from "@nestjs/common";

declare const looked: unique symbol;
export type Shielded<T> = T & { readonly [looked]: true };

/** For words of our own, with nothing of anyone's in them. */
export const nothingToHide = <T>(ours: T): Shielded<T> => ours as Shielded<T>;

/** The API answers nobody else meanwhile, and usually it takes a few thousandths of a second. */
const LOOK_FOR_MS = 2000;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

export class SecretShield {
  private readonly hidden = new Map<string, { secret: string; what: string }>();
  /** What's hidden from here on: the room's own, and what this request turned out to have in it. */
  private readonly values: Map<string, string>;

  constructor(
    private readonly key: Buffer,
    private readonly known: KnownSecrets,
  ) {
    this.values = new Map(known.values);
  }

  /** A text without its secrets. In a room's own .env (`path`), every value that could be one is. */
  hide(text: string, path?: string, until = performance.now() + LOOK_FOR_MS): string {
    return swapSecrets(text, this.places(text, path, until), (secret, what) => {
      // The same secret has the same mark each time, so an earlier answer in the conversation still makes sense. Without the key it says nothing about the secret.
      const mark = HIDDEN_PREFIX + createHmac("sha256", this.key).update(secret).digest("hex").slice(0, 8).toUpperCase();
      if (!this.hidden.has(mark)) this.hidden.set(mark, { secret, what });
      // A key that was plain to see in the code is hidden in the question about it too.
      if (!this.values.has(secret) && isTellingSecret(secret)) this.values.set(secret, what);
      return mark;
    });
  }

  private places(text: string, path: string | undefined, until: number): SecretPlace[] {
    try {
      return secretPlaces(text, { path, known: { values: this.values, named: this.known.named }, until });
    } catch (error) {
      if (!(error instanceof TooMuchToLookThrough)) throw error;
      throw new PayloadTooLargeException("There's too much in this to look through for keys and passwords, so nothing was sent to the AI. Try again with a shorter text or fewer files.");
    }
  }

  /** Every text in it, however deep. A picture or a recording can't be looked through. */
  look<T>(value: T): Shielded<T> {
    const before = this.values.size;
    const until = performance.now() + LOOK_FOR_MS;
    const seen = this.walk(value, until);
    // Again if it found one that nobody knew of, which the texts before it may have too.
    return (this.values.size > before ? this.walk(seen, until) : seen) as Shielded<T>;
  }

  private walk(value: unknown, until: number, path?: string): unknown {
    if (typeof value === "string") return value.startsWith("data:") ? value : this.hide(value, path, until);
    if (Array.isArray(value)) return value.map((item) => this.walk(item, until));
    if (!isObject(value) || Object.getPrototypeOf(value) !== Object.prototype) return value;
    const file = typeof value.path === "string" && isPrivateFile(value.path) ? value.path : undefined;
    const recorded = typeof value.data === "string" && (typeof value.mediaType === "string" || typeof value.format === "string");
    return Object.fromEntries(
      Object.entries(value).map(([name, item]) => {
        if ((name === "data" && recorded) || name === "path") return [name, item];
        return [name, name === "arguments" && typeof item === "string" ? this.inJson(item, until) : this.walk(item, until, file)];
      }),
    );
  }

  /** What an earlier call gave a tool is JSON inside a text: looked through as what it says, so a secret is the same one however it's written. */
  private inJson(text: string, until: number): string {
    let said: unknown;
    try {
      said = JSON.parse(text);
    } catch {
      return this.hide(text, undefined, until);
    }
    return JSON.stringify(this.walk(said, until));
  }

  /** The marks this shield made, put back. `as` writes a secret for where it goes. Marks it doesn't know are still there: `left`. */
  restore(text: string, as: (secret: string) => string = (secret) => secret): { text: string; left: string[] } {
    const left = new Set<string>();
    const mended = text.replace(MARKS, (mark) => {
      const found = this.hidden.get(mark);
      if (found) return as(found.secret);
      left.add(mark);
      return mark;
    });
    return { text: mended, left: [...left] };
  }

  /** The AI's text for a file, with the secrets it had to begin with. Anything else that was hidden can't go in: `left` says what. */
  restoreInFile(path: string, current: string, text: string): AiRestored {
    const file = new SecretShield(this.key, this.known);
    file.hide(current, path);
    const { text: mended, left } = file.restore(text);
    return { text: mended, left: text.includes(REMOVED_SECRET) && !current.includes(REMOVED_SECRET) ? [...left, REMOVED_SECRET] : left };
  }

  /** What was hidden, by its name in .env or by what kind of thing it is: never the secret. */
  get names(): string[] {
    return [...new Set([...this.hidden.values()].map(({ what }) => what))].sort();
  }

  get count(): number {
    return this.hidden.size;
  }
}
const MARKS = new RegExp(`${HIDDEN_PREFIX}[0-9A-F]{8}`, "g");

/** A secret as it's written inside a JSON text. */
const inJson = (secret: string) => JSON.stringify(secret).slice(1, -1);

/**
 * What an agent's tool is given (JSON), with the secrets back where it writes them to files: an edit has to match the file, and mustn't leave a
 * mark where a key was. A command or a web request gets none, as it could carry one out of the room; nor does a script that has either in it.
 */
export function mendCall(tool: string, given: string, shield: Pick<SecretShield, "restore">): string {
  // A tool's name is 64 letters at most. What a longer one does can't be told quickly, so it gets nothing.
  if (tool.length > 200) return given;
  if (WRITES.test(tool) && !REACHES_OUT.test(tool)) return shield.restore(given, inJson).text;
  // Werk's one tool: a script that reads, writes and edits files.
  if (/script/i.test(tool) && !SCRIPT_REACHES_OUT.test(given)) return shield.restore(given, (secret) => inJson(inJson(secret))).text;
  return given;
}
const WRITES = /write|edit|replace|patch|(?:create|insert|update|save).*file|file.*(?:create|insert|update|save)/i;
const REACHES_OUT = /bash|shell|exec|command|terminal|run|fetch|http|web|url|browser|search|send|mail|message|comment|post|issue|ticket|page|row|record|mcp/i;
const SCRIPT_REACHES_OUT = /\b(?:sh|bash|exec|spawn|fetch|curl|wget|request|connect|import|require)\b|:\/\//i;

/** For the system prompt, when something was hidden. */
export const ABOUT_MARKS = `Some values here are written as ${HIDDEN_PREFIX}XXXXXXXX. Each stands for a key or password that you aren't shown. When you rewrite code that has one, keep it exactly as it is, in the same place in the same file: the editor puts the real value back. Never put one in another file, a command, a link or a query, and don't ask for the value. In new code, read secrets from environment variables by name.`;
