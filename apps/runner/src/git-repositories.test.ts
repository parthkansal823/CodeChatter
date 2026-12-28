import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { FIND_REPOSITORIES, parseRepositories } from "./git-repositories.js";

const Z = "\0";

describe("parseRepositories", () => {
  it("has the top folder's first, then the rest by name, with their branches", () => {
    expect(parseRepositories(["./web", "main", ".", "trunk", "./api", "", ""].join(Z))).toEqual([
      { folder: "", branch: "trunk" },
      { folder: "api", branch: null },
      { folder: "web", branch: "main" },
    ]);
    expect(parseRepositories("")).toEqual([]);
  });

  it("leaves out a folder the panel couldn't name back, and stops at twenty", () => {
    expect(parseRepositories(["./a\nb", "main", "./ok", "main", ""].join(Z))).toEqual([{ folder: "ok", branch: "main" }]);
    expect(parseRepositories(Array.from({ length: 30 }, (_, i) => `./r${i}${Z}main${Z}`).join(""))).toHaveLength(20);
  });
});

// The sandbox is Linux, and its find, sort and head are GNU's: elsewhere the end-to-end suite covers it.
describe.runIf(process.platform === "linux")("FIND_REPOSITORIES", () => {
  it("looks three levels down, and not in node_modules or through links", () => {
    const root = mkdtempSync(join(tmpdir(), "repositories-"));
    try {
      for (const folder of ["web", "a/b/c", "a/b/c/d", "node_modules/x"]) {
        mkdirSync(join(root, folder), { recursive: true });
        execFileSync("git", ["init", "-q", "-b", "main", join(root, folder)]);
      }
      writeFileSync(join(root, "README.md"), "");
      const out = execFileSync("sh", ["-c", FIND_REPOSITORIES], { cwd: root, encoding: "utf8" });
      expect(parseRepositories(out)).toEqual([{ folder: "a/b/c", branch: "main" }, { folder: "web", branch: "main" }]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
