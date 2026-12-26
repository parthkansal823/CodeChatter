/** Emacs key bindings, the part with no editor in it: reading key presses, the C-x prefix, the kill ring, and where words end. */

type KeyPress = Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "altKey" | "metaKey" | "shiftKey">;

export type EmacsCommand =
  | "forward-char" | "backward-char" | "next-line" | "previous-line" | "line-start" | "line-end"
  | "forward-word" | "backward-word" | "buffer-start" | "buffer-end" | "page-down" | "page-up" | "recenter"
  | "set-mark" | "cancel" | "swap-point-and-mark" | "select-all"
  | "kill-line" | "kill-region" | "copy-region" | "kill-word" | "backward-kill-word" | "yank" | "yank-pop"
  | "delete-char" | "transpose-chars" | "upcase-word" | "downcase-word" | "capitalize-word" | "open-line" | "newline"
  | "undo" | "save" | "find" | "find-back" | "palette" | "quick-open";

const BINDINGS: Record<string, EmacsCommand> = {
  "C-f": "forward-char", "C-b": "backward-char", "C-n": "next-line", "C-p": "previous-line", "C-a": "line-start", "C-e": "line-end",
  "M-f": "forward-word", "M-b": "backward-word", "M-<": "buffer-start", "M->": "buffer-end", "C-v": "page-down", "M-v": "page-up", "C-l": "recenter",
  "C-Space": "set-mark", "C-g": "cancel", "C-x C-x": "swap-point-and-mark", "C-x h": "select-all",
  // Browsers keep Ctrl+W for closing the tab, so Emacs's other key for it matters here.
  "C-k": "kill-line", "C-w": "kill-region", "S-Delete": "kill-region", "M-w": "copy-region", "M-d": "kill-word", "M-Backspace": "backward-kill-word", "C-y": "yank", "M-y": "yank-pop",
  "C-d": "delete-char", "C-t": "transpose-chars", "M-u": "upcase-word", "M-l": "downcase-word", "M-c": "capitalize-word", "C-o": "open-line", "C-j": "newline",
  "C-/": "undo", "C-_": "undo", "C-x u": "undo", "C-x C-s": "save", "C-s": "find", "C-r": "find-back", "M-x": "palette", "C-x b": "quick-open", "C-x C-f": "quick-open",
};
const PREFIXES = new Set(Object.keys(BINDINGS).filter((keys) => keys.includes(" ")).map((keys) => keys.split(" ")[0]!));

/** A key press as Emacs writes it ("C-f", "M-<", "S-Delete", "u"), or null for one it leaves alone (a lone modifier, AltGr, Cmd). */
export function emacsKey(event: KeyPress): string | null {
  if (event.metaKey || (event.ctrlKey && event.altKey) || /^(Control|Shift|Alt|AltGraph|Meta|CapsLock|Dead|Process)$/.test(event.key)) return null;
  const modifier = event.ctrlKey ? "C-" : event.altKey ? "M-" : "";
  if (event.code === "Space") return `${modifier}Space`;
  if (event.key.length > 1) return `${modifier}${event.shiftKey ? "S-" : ""}${event.key}`;
  let key = event.key;
  // On a Mac, Option with a letter types another character: go by the key's place then.
  if (event.altKey && event.key.charCodeAt(0) > 126) {
    const place = /^Key([A-Z])$/.exec(event.code)?.[1];
    key = place ?? (event.code === "Comma" && event.shiftKey ? "<" : event.code === "Period" && event.shiftKey ? ">" : key);
  }
  // C-S-f is left to the room (Search in files), so a letter with Shift isn't the plain one.
  if (modifier && event.shiftKey && /^[a-z]$/i.test(key)) return `${modifier}S-${key.toLowerCase()}`;
  return modifier + (/^[A-Z]$/.test(key) && modifier ? key.toLowerCase() : key);
}

export type KeyResult = { kind: "command"; command: EmacsCommand } | { kind: "prefix"; keys: string } | { kind: "undefined"; keys: string } | { kind: "none" };

/** Key presses into commands, remembering a prefix (C-x) until the next one. */
export class EmacsKeys {
  private prefix: string | null = null;

  press(key: string): KeyResult {
    const prefix = this.prefix;
    this.prefix = null;
    if (prefix) {
      if (key === "C-g") return { kind: "command", command: "cancel" };
      const command = BINDINGS[`${prefix} ${key}`];
      return command ? { kind: "command", command } : { kind: "undefined", keys: `${prefix} ${key}` };
    }
    if (PREFIXES.has(key)) {
      this.prefix = key;
      return { kind: "prefix", keys: key };
    }
    const command = BINDINGS[key];
    return command ? { kind: "command", command } : { kind: "none" };
  }

  reset() {
    this.prefix = null;
  }
}

export const KILL_RING_SIZE = 10;

/** What was killed, newest first. Kills in a row are one entry; M-y after C-y goes back through older ones. */
export class KillRing {
  private entries: string[] = [];
  private at = 0;

  /** `join`: this kill came straight after another, so it adds to it: after it, or before it when killing backwards. */
  kill(text: string, join: "after" | "before" | null = null) {
    if (!text) return;
    if (join && this.entries.length) this.entries[0] = join === "after" ? this.entries[0]! + text : text + this.entries[0]!;
    else this.entries = [text, ...this.entries].slice(0, KILL_RING_SIZE);
    this.at = 0;
  }

  /** What C-y puts in: the last kill, or the one M-y stopped at. */
  yank(): string | null {
    return this.entries[this.at] ?? null;
  }

  /** The one before that, and round again after the oldest. */
  older(): string | null {
    if (!this.entries.length) return null;
    this.at = (this.at + 1) % this.entries.length;
    return this.entries[this.at]!;
  }
}

/** A place in a file, counted from 1 as Monaco does. */
export type Place = { lineNumber: number; column: number };
export type Lines = { count: number; line: (lineNumber: number) => string };
const WORD = /[\p{L}\p{N}\p{M}_]/u;

/** Where M-f goes: past anything that isn't a word, to the end of the next word, over lines when needed. */
export function wordEnd(lines: Lines, from: Place): Place {
  let index = from.column - 1;
  for (let lineNumber = from.lineNumber; lineNumber <= lines.count; lineNumber++, index = 0) {
    const text = lines.line(lineNumber);
    while (index < text.length && !WORD.test(charAt(text, index))) index += charAt(text, index).length;
    if (index >= text.length) continue;
    while (index < text.length && WORD.test(charAt(text, index))) index += charAt(text, index).length;
    return { lineNumber, column: index + 1 };
  }
  return { lineNumber: lines.count, column: lines.line(lines.count).length + 1 };
}

/** Where M-b goes: back to the start of the word before. */
export function wordStart(lines: Lines, from: Place): Place {
  let index = from.column - 1;
  for (let lineNumber = from.lineNumber; lineNumber >= 1; lineNumber--) {
    const text = lines.line(lineNumber);
    if (lineNumber !== from.lineNumber) index = text.length;
    while (index > 0 && !WORD.test(charBefore(text, index))) index -= charBefore(text, index).length;
    if (index === 0) continue;
    while (index > 0 && WORD.test(charBefore(text, index))) index -= charBefore(text, index).length;
    return { lineNumber, column: index + 1 };
  }
  return { lineNumber: 1, column: 1 };
}

/** Whole characters, so an emoji (two units in a string) is never cut in half. */
const charAt = (text: string, index: number) => String.fromCodePoint(text.codePointAt(index)!);
function charBefore(text: string, index: number): string {
  const pair = index > 1 && /[\uD800-\uDBFF]/.test(text[index - 2]!) && /[\uDC00-\uDFFF]/.test(text[index - 1]!);
  return text.slice(index - (pair ? 2 : 1), index);
}

/** C-t on a line: the characters around the cursor swapped (the two before it, at the line's end), or null when there aren't two. */
export function transpose(text: string, column: number): { from: number; to: number; text: string } | null {
  let index = column - 1;
  if (index >= text.length && text.length) index = text.length - charBefore(text, text.length).length;
  if (index <= 0 || index >= text.length) return null;
  const before = charBefore(text, index);
  const after = charAt(text, index);
  return { from: index - before.length + 1, to: index + after.length + 1, text: after + before };
}

/** The end of `text` once it's put in at `start`. */
export function endOf(start: Place, text: string): Place {
  const lines = text.split(/\r\n|\r|\n/);
  const last = lines.at(-1)!;
  return lines.length === 1 ? { lineNumber: start.lineNumber, column: start.column + last.length } : { lineNumber: start.lineNumber + lines.length - 1, column: last.length + 1 };
}

/** M-c: the first letter up, the rest down, leaving what's before the word as it is. */
export function capitalize(text: string): string {
  const lower = text.toLowerCase();
  return lower.replace(/[\p{L}\p{N}]/u, (letter) => letter.toUpperCase());
}
