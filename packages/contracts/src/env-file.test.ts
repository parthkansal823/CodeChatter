import { describe, expect, it } from "vitest";

import { envForFile, foldersUp, readEnv } from "./env-file.js";

const asObject = (text: string) => Object.fromEntries(readEnv(text).map(({ name, value }) => [name, value]));

describe("reading a .env", () => {
  it("takes what dotenv does", () => {
    expect(
      asObject(
        [
          "# a comment",
          "PLAIN=one",
          "export EXPORTED = two ",
          "EMPTY=",
          "HASH=a#b # and a comment",
          "ONLY_COMMENT= # nothing",
          `SINGLE='as it is \\n $HOME # still'`,
          `DOUBLE="two\\nlines and a \\"quote\\"" # comment`,
          'LONG="first',
          'second"',
          "OPEN='it is",
          "NOT A SETTING",
          "#OFF=1",
          "URL=postgres://a:b@db/x?y=1&z=2",
          "PLAIN=last",
        ].join("\r\n"),
      ),
    ).toEqual({
      EXPORTED: "two",
      EMPTY: "",
      HASH: "a#b",
      ONLY_COMMENT: "",
      SINGLE: "as it is \\n $HOME # still",
      DOUBLE: 'two\nlines and a "quote"',
      LONG: "first\nsecond",
      OPEN: "'it is",
      URL: "postgres://a:b@db/x?y=1&z=2",
      PLAIN: "last",
    });
  });

  it("gives a file the .env beside it, then those above", () => {
    const files: Record<string, string> = { ".env": "A=root\nB=root", "api/.env": "B=api\nC=api" };
    expect(foldersUp("api/src/main.py")).toEqual(["api/src/", "api/", ""]);
    expect(foldersUp("main.py")).toEqual([""]);
    const env = envForFile("api/src/main.py", (path) => files[path] ?? null);
    expect(Object.fromEntries(env.map(({ name, value }) => [name, value]))).toEqual({ A: "root", B: "api", C: "api" });
    expect(envForFile("web/a.js", (path) => files[path] ?? null)).toEqual([{ name: "A", value: "root" }, { name: "B", value: "root" }]);
  });
});
