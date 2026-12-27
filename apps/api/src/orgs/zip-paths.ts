/** Names from rooms made safe to unpack anywhere: nothing leaves the folder it's in, nothing Windows can't hold, and no two the same. */

/** What a name may take up. File systems stop at 255 bytes, and " (2)" may still be added. */
const MAX_BYTES = 200;
/** Windows opens a device for these, whatever comes after a dot. */
const RESERVED = /^(?:con|prn|aux|nul|conin\$|conout\$|clock\$|com[0-9¹²³]|lpt[0-9¹²³]) *(?:\.|$)/i;

/** Cut to a number of bytes, between characters. */
function cut(text: string, bytes: number): string {
  let out = "";
  let size = 0;
  for (const char of text) {
    size += Buffer.byteLength(char);
    if (size > bytes) break;
    out += char;
  }
  return out;
}

const extensionOf = (name: string): string => /[^.](\.[^. ]{1,15})$/.exec(name)?.[1] ?? "";

/** One part of a path, as it can be written on any system. */
export function cleanName(raw: string, maxBytes: number = MAX_BYTES): string {
  let name = raw
    .normalize("NFC")
    // Control characters, halves of characters, those that hide or turn text round, and what Windows doesn't take.
    .replace(/[\p{Cc}\p{Cs}\p{Cf}\p{Zl}\p{Zp}<>:"/\\|?*]/gu, "_");
  if (Buffer.byteLength(name) > maxBytes) {
    const extension = extensionOf(name);
    name = cut(name.slice(0, name.length - extension.length), maxBytes - Buffer.byteLength(extension)) + extension;
  }
  // Windows drops these from the end, so "a." and "a" would be one file; and "." and ".." are ways out.
  name = name.replace(/[. ]+$/, (end) => "_".repeat(Math.min(end.length, 2)));
  if (RESERVED.test(name)) name = `_${name}`;
  return name || "_";
}

/** The paths in one folder of the zip. Each file of the room gets one of its own, the same folder always under the same name. */
export class ZipPaths {
  private readonly used = new Set<string>();
  private readonly folders = new Map<string, string>([["", ""]]);

  /** Where a file goes. Every call is another file, even with the same path. */
  file(path: string): string {
    const parts = path.split("/").filter((part) => part !== "");
    const name = parts.pop() ?? "";
    return this.take(this.folder(parts), name);
  }

  private folder(parts: string[]): string {
    const key = parts.join("/");
    const known = this.folders.get(key);
    if (known !== undefined) return known;
    const made = `${this.take(this.folder(parts.slice(0, -1)), parts.at(-1)!)}/`;
    this.folders.set(key, made);
    return made;
  }

  private take(folder: string, raw: string): string {
    const name = cleanName(raw);
    const extension = extensionOf(name);
    const stem = name.slice(0, name.length - extension.length);
    for (let n = 1; ; n += 1) {
      const path = folder + (n === 1 ? name : `${stem} (${n})${extension}`);
      // Windows and macOS don't tell capitals apart.
      const key = path.toLowerCase();
      if (this.used.has(key)) continue;
      this.used.add(key);
      return path;
    }
  }
}
