/** Names made safe to unpack: no way out of the folder, nothing a system can't hold, and no two files in one place. */
import { describe, expect, it } from "vitest";

import { cleanName, ZipPaths } from "./zip-paths.js";

describe("cleanName", () => {
  it("leaves ordinary names as they are", () => {
    for (const name of ["main.py", ".env", ".gitignore", "Déjà vu.txt", "नमस्ते.md", "a b (2).txt", "🎉.png", "console.log", "common", "...dots"]) expect(cleanName(name)).toBe(name.normalize("NFC"));
  });

  it("has no way out, and nothing hidden", () => {
    expect(["..", ".", "", "...", "a/b", "a\\b", "C:"].map((name) => cleanName(name))).toEqual(["__", "_", "_", "__", "a_b", "a_b", "C_"]);
    expect(cleanName("a\u0000b\nc\u007f")).toBe("a_b_c_");
    // Turns the rest of the name round, so "gpj.exe" reads as "exe.jpg".
    expect(cleanName("photo\u202egpj.exe")).toBe("photo_gpj.exe");
    expect(cleanName("half\ud800")).toBe("half_");
  });

  it("is a name Windows can hold", () => {
    expect(cleanName('a<b>c:"d|e?f*')).toBe("a_b_c__d_e_f_");
    expect(["trailing.", "trailing ", "x. ."].map((name) => cleanName(name))).toEqual(["trailing_", "trailing_", "x__"]);
    for (const name of ["con", "CON.txt", "nul", "Aux.tar.gz", "com1", "LPT9.log", "com¹", "prn .txt", "CONOUT$"]) expect(cleanName(name)).toBe(`_${name}`);
  });

  it("is cut between characters, with its extension kept", () => {
    const long = cleanName(`${"é".repeat(300)}.json`);
    expect(Buffer.byteLength(long)).toBeLessThanOrEqual(200);
    expect(long).toMatch(/^é+\.json$/);
    expect(cleanName("🎉".repeat(100), 10)).toBe("🎉🎉");
    expect(cleanName(`${"a".repeat(9)} b`, 10)).toBe(`${"a".repeat(9)}_`);
  });
});

describe("ZipPaths", () => {
  it("keeps the folders, the same one always under the same name", () => {
    const paths = new ZipPaths();
    expect(["src/a.ts", "src/b.ts", "a:b/x", "a:b/y", "a?b/x", "README.md"].map((path) => paths.file(path))).toEqual(["src/a.ts", "src/b.ts", "a_b/x", "a_b/y", "a_b (2)/x", "README.md"]);
  });

  it("never puts two files in one place, nor a file where a folder is", () => {
    const paths = new ZipPaths();
    expect(["a?.txt", "a*.txt", "A_.txt", "a_ (2).txt", "same", "same", "a|/x", "a>"].map((path) => paths.file(path))).toEqual(["a_.txt", "a_ (2).txt", "A_ (3).txt", "a_ (2) (2).txt", "same", "same (2)", "a_/x", "a_ (2)"]);
  });

  it("stays in its folder whatever the path says", () => {
    const paths = new ZipPaths();
    for (const path of ["../../etc/passwd", "/etc/passwd", "C:\\Windows\\x", "a/../../b", "//server/share", "./x", ""]) {
      const safe = paths.file(path);
      expect(safe).not.toMatch(/^\/|\\|:/);
      expect(safe.split("/").every((part) => part && !/^\.+$/.test(part))).toBe(true);
    }
  });
});
