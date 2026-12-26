import { describe, expect, it } from "vitest";

import { howToRun, runKeyFor, shebangOf } from "./how-to-run.js";
import { RoomConfig } from "./room-config.js";

describe("howToRun", () => {
  it("prefers the room's own command, the most exact first", () => {
    const config = { run: { ".py": "uv run {file}", "tools/seed.py": "python3 {file} --all", Makefile: "make test" } };
    expect(howToRun("main.py", config)).toEqual({ kind: "own", command: "uv run {file}" });
    expect(howToRun("tools/seed.py", config)).toEqual({ kind: "own", command: "python3 {file} --all" });
    expect(howToRun("app/Makefile", config)).toEqual({ kind: "own", command: "make test" });
    expect(howToRun("main.js", config)).toMatchObject({ kind: "language", language: "javascript" });
  });
  it("runs a script by its first line when nothing else says", () => {
    expect(howToRun("deploy", null, "#!/usr/bin/env fish\necho hi")).toEqual({ kind: "shebang", program: "fish", args: [] });
    expect(howToRun("notes.txt", null, "hello")).toBeNull();
    // A name every object has isn't a command.
    expect(howToRun("constructor", { run: {} })).toBeNull();
  });
});

describe("shebangOf", () => {
  it("reads a path, env, and env -S with arguments", () => {
    expect(shebangOf("#!/bin/zsh -f\n")).toEqual({ program: "zsh", args: ["-f"] });
    expect(shebangOf("#! /usr/bin/env -S deno run --allow-net\r\n")).toEqual({ program: "deno", args: ["run", "--allow-net"] });
  });
  it("takes nothing that could be more than a word in a command", () => {
    for (const line of ["#!/bin/sh; rm -rf ~", "#!/usr/bin/env $(id)", "#!`id`", "#!", "#!/usr/bin/env", "#!--help", "print(1)"]) expect(shebangOf(line), line).toBeNull();
  });
});

describe("room.json", () => {
  it("names files as Run looks for them", () => {
    expect([runKeyFor("a/b.JL"), runKeyFor("Makefile"), runKeyFor(".env")]).toEqual([".jl", "Makefile", ".env"]);
  });
  it("takes tools with a version, and nothing that isn't a package's name", () => {
    expect(RoomConfig.safeParse({ tools: ["julia", "python=3.9.*", "go>=1.22"] }).success).toBe(true);
    for (const tool of ["--help", "a b", "x;id", "https://x.test/a", "../a", ""]) expect(RoomConfig.safeParse({ tools: [tool] }).success, tool).toBe(false);
  });
});
