import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

import { planFor } from "./plans.js";
import { outcomeOf, outcomeOfTest, trialOf } from "./when-broke-box.js";

const test = { input: "2 2\n", expected: "4\n", timeLimitMs: 1500 };
const room = () => ({});

describe("what's tried on each version", () => {
  it("is a command as it was typed", () => {
    expect(trialOf({ command: "npm test" }, room)).toEqual({ script: "npm test", path: "" });
  });

  it("is a file as Run has it, with the room's own settings", () => {
    const context = { env: [{ name: "MODE", value: "it's on" }] };
    const trial = trialOf({ file: { path: "src/main.py" } }, () => context);
    expect(trial?.path).toBe("src/main.py");
    expect(trial?.script.endsWith(planFor("src/main.py", context)!.script)).toBe(true);
    expect(trial?.script).toContain("export MODE=");
  });

  it("is a test with its input and its own time limit, compiled first where that's needed", () => {
    const python = trialOf({ file: { path: "main.py", test } }, room);
    expect(python?.test).toEqual({ env: ["CC_INPUT=2 2\n"], expected: "4\n" });
    expect(python?.script).toContain(`printf '%s' "$CC_INPUT" | timeout -s KILL 2s `);
    const cpp = trialOf({ file: { path: "main.cpp", test } }, room)!.script;
    expect(cpp.indexOf("g++")).toBeGreaterThan(-1);
    expect(cpp.indexOf("g++")).toBeLessThan(cpp.indexOf("$CC_INPUT"));
  });

  it("is nothing for a file nobody knows how to run", () => {
    expect(trialOf({ file: { path: "notes.md" } }, room)).toBeNull();
    expect(trialOf({ file: { path: "notes.md", test } }, room)).toBeNull();
  });

  it("says nothing about a version from before the file was made", () => {
    const trial = trialOf({ file: { path: "not/here yet.py" } }, room)!;
    const ran = spawnSync("sh", ["-c", trial.script, "cc-run", trial.path], { encoding: "utf8" });
    expect(ran.stdout).toBe("not/here yet.py isn't in this version.\n");
    expect(outcomeOf(ran.status)).toBe("skip");
  });
});

describe("how a test came out", () => {
  it("compares what was printed as Run tests does", () => {
    expect(outcomeOfTest(0, "4", "4\n")).toBe("pass");
    expect(outcomeOfTest(0, "4  \r\n\n", "4\n")).toBe("pass");
    expect(outcomeOfTest(0, "0\n", "4\n")).toBe("fail");
  });

  it("fails on an error or its own time limit, whatever was printed", () => {
    expect(outcomeOfTest(1, "4\n", "4\n")).toBe("fail");
    expect(outcomeOfTest(137, "4\n", "4\n")).toBe("fail");
  });

  it("can't tell when the program isn't there or the search's own limit ended it", () => {
    for (const exitCode of [124, 125, 126, 127, null]) expect(outcomeOfTest(exitCode, "4\n", "4\n")).toBe("skip");
  });
});
