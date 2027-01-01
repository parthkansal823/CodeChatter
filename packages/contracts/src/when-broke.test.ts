import { describe, expect, it } from "vitest";

import { JudgeCase } from "./run.js";
import { WHEN_BROKE_LIMITS, WhenBrokeInput, WhenBrokeRunnerInput } from "./when-broke.js";

const test = { input: "2 2\n", expected: "4\n", timeLimitMs: 2000 };

describe("what When did it break? can be asked", () => {
  it("takes a command, a file, or one of a file's tests", () => {
    for (const asked of [{ command: "npm test" }, { file: { path: "src/main.py" } }, { file: { path: "src/main.py", test } }]) {
      expect(WhenBrokeInput.parse(asked)).toEqual({ ...asked, timeoutSeconds: 60 });
    }
  });

  it("takes one of them, not both and not neither", () => {
    const edits = { timeoutSeconds: 60, base: null, baseAt: null, edits: [], names: {} };
    for (const asked of [{}, { command: "npm test", file: { path: "main.py" } }]) {
      expect(WhenBrokeInput.safeParse(asked).success).toBe(false);
      expect(WhenBrokeRunnerInput.safeParse({ ...asked, ...edits }).success).toBe(false);
    }
  });

  it("refuses a file outside the room, and a test longer than any can be", () => {
    expect(WhenBrokeInput.safeParse({ file: { path: "../secrets.py" } }).success).toBe(false);
    expect(WhenBrokeInput.safeParse({ file: { path: "main.py", test: { ...test, input: "x".repeat(WHEN_BROKE_LIMITS.testChars + 1) } } }).success).toBe(false);
  });

  it("takes any test Run tests does", () => {
    const longest = { input: "x".repeat(256 * 1024), expected: "y".repeat(256 * 1024) };
    expect(JudgeCase.safeParse(longest).success).toBe(true);
    expect(WhenBrokeInput.safeParse({ file: { path: "main.py", test: { ...test, ...longest } } }).success).toBe(true);
  });
});
