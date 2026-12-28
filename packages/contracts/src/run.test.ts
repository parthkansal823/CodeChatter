import { describe, expect, it } from "vitest";

import { blockLanguage, runnableLanguage, RunnerRunInput, RunStartInput, WorkspacePath } from "./run.js";

describe("runnableLanguage", () => {
  it("knows the sandbox languages by extension, case-insensitively", () => {
    expect(runnableLanguage("main.py")?.label).toBe("Python");
    expect(runnableLanguage("src/server.js")?.label).toBe("Node.js");
    expect(runnableLanguage("a/b/Solution.JAVA")?.label).toBe("Java");
    expect(runnableLanguage("two_sum.cpp")?.language).toBe("cpp");
  });

  it("returns null for files it can't run", () => {
    for (const path of ["README.md", "index.html", "Makefile", ".env", "data.json", "go.mod"]) {
      expect(runnableLanguage(path)).toBeNull();
    }
  });
});

describe("blockLanguage", () => {
  it("knows a language by its extension, its name and what people call it", () => {
    expect(blockLanguage("py")).toEqual({ extension: "py", language: "python", label: "Python" });
    expect(blockLanguage("Python")?.extension).toBe("py");
    expect(blockLanguage("bash")?.extension).toBe("sh");
    expect(blockLanguage("C++")?.extension).toBe("cpp");
    expect(blockLanguage("golang")?.language).toBe("go");
    expect(blockLanguage("typescript")?.extension).toBe("ts");
    expect(blockLanguage("js title=app.js")?.extension).toBe("js");
  });

  it("doesn't run what isn't a language", () => {
    for (const name of ["", null, undefined, "mermaid", "math", "json", "text", "constructor", "__proto__"]) expect(blockLanguage(name), String(name)).toBeNull();
  });
});

describe("what a run is of", () => {
  const block = { page: "abcdefgh-1234", id: "y:12:3" };

  it("is a file or a page's block, never both or neither", () => {
    expect(RunStartInput.safeParse({ roomId: "TEAM22", path: "main.py" }).success).toBe(true);
    expect(RunStartInput.safeParse({ roomId: "TEAM22", block }).success).toBe(true);
    expect(RunnerRunInput.safeParse({ block }).data).toEqual({ block, stateVector: "" });
    expect(RunStartInput.safeParse({ roomId: "TEAM22" }).success).toBe(false);
    expect(RunStartInput.safeParse({ roomId: "TEAM22", path: "main.py", block }).success).toBe(false);
  });

  it("takes no code, and no page outside the room", () => {
    expect(RunStartInput.safeParse({ roomId: "TEAM22", block: { ...block, code: "rm -rf /" } }).data?.block).toEqual(block);
    expect(RunStartInput.safeParse({ roomId: "TEAM22", block: { page: "x:room:OTHER1:files", id: "a" } }).success).toBe(false);
  });
});

describe("WorkspacePath", () => {
  it("accepts workspace-relative paths", () => {
    expect(WorkspacePath.safeParse("src/app/main.py").success).toBe(true);
  });

  it("rejects absolute paths and traversal", () => {
    for (const path of ["/etc/passwd", "../secret", "a/../../b", "a//b", "./main.py", ""]) {
      expect(WorkspacePath.safeParse(path).success, path).toBe(false);
    }
  });
});
