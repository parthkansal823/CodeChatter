/** A room's `.env` files as programs see them: what Run gives a program, and where "Move to .env" puts a key. */

/** Folders from a file's own up to the room's root: "a/b/c.py" gives "a/b/", "a/", "". */
export const foldersUp = (path: string): string[] => {
  const parts = path.split("/").slice(0, -1);
  return [...parts.map((_, i) => `${parts.slice(0, parts.length - i).join("/")}/`), ""];
};

const LINE = /^[ \t]*(?:export[ \t]+)?([A-Za-z_][A-Za-z0-9_]*)[ \t]*=[ \t]*/;
const MAX_ENV = 64 * 1024;

/**
 * The settings in a .env, the last of a name winning, as dotenv reads them: '…' and `…` as they are, "…" with \n and friends, a comment
 * after a space and #. `$OTHER` isn't filled in.
 */
export function readEnv(text: string): Array<{ name: string; value: string }> {
  const settings = new Map<string, string>();
  const lines = text.slice(0, MAX_ENV).replace(/\r\n?/g, "\n").replace(/^\uFEFF/, "");
  for (let at = 0; at < lines.length; ) {
    const newline = lines.indexOf("\n", at);
    let end = newline === -1 ? lines.length : newline;
    const line = lines.slice(at, end);
    const start = LINE.exec(line);
    if (start) {
      const from = at + start[0].length;
      const quote = lines[from];
      let value = lines.slice(from, end).replace(/(?:^|[ \t])#[^\n]*$/, "").trim();
      if (quote === '"' || quote === "'" || quote === "`") {
        let close = from + 1;
        while (close < lines.length && lines[close] !== quote) close += quote === '"' && lines[close] === "\\" ? 2 : 1;
        // A quote nobody closed is part of the value.
        if (close < lines.length) {
          value = lines.slice(from + 1, close);
          if (quote === '"') value = value.replace(/\\([nrt"\\])/g, (_, char: string) => ({ n: "\n", r: "\r", t: "\t" })[char] ?? char);
          const after = lines.indexOf("\n", close);
          end = after === -1 ? lines.length : after;
        }
      }
      settings.delete(start[1]!);
      settings.set(start[1]!, value);
    }
    at = end + 1;
  }
  return [...settings].map(([name, value]) => ({ name, value }));
}

/** What a program in this file is given: the .env beside it, then those in the folders above, the nearest winning. `read` gives a file's text, or null. */
export function envForFile(path: string, read: (path: string) => string | null): Array<{ name: string; value: string }> {
  const settings = new Map<string, string>();
  for (const folder of foldersUp(path)) {
    for (const { name, value } of readEnv(read(`${folder}.env`) ?? "")) if (!settings.has(name)) settings.set(name, value);
  }
  return [...settings].map(([name, value]) => ({ name, value }));
}
