import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";

import { handOver, judge, judgePlanFor, normalizeOutput } from "./judge.js";
import type { RoomSandbox } from "./sandbox.js";

/** A sandbox whose program prints these chunks. */
function printing(...chunks: Buffer[]): Pick<RoomSandbox, "exec"> {
  const stream = new PassThrough();
  return {
    exec: async () => ({
      stream,
      demux: (stdout: NodeJS.WritableStream) => {
        for (const chunk of chunks) stdout.write(chunk);
        setTimeout(() => stream.end(), 5);
        stream.resume();
      },
      resize: async () => {},
      exitCode: async () => 0,
    }),
  } as unknown as Pick<RoomSandbox, "exec">;
}
const verdictOf = async (sandbox: Pick<RoomSandbox, "exec">, expected: string) => {
  for await (const event of judge(sandbox, "a.py", [{ input: "", expected }], 2000)) if (event.type === "case") return event;
  return null;
};

describe("judge", () => {
  it("hands over any input in settings a program can be started with", () => {
    expect(handOver("2 3\n")).toEqual({ env: ["CC_INPUT=2 3\n"], print: `printf '%s' "$CC_INPUT"` });
    expect(handOver("").env).toEqual(["CC_INPUT="]);
    // Four bytes each, and two of JavaScript's characters: none may be cut in half.
    const input = `x${"😀".repeat(70_000)}`;
    const { env, print } = handOver(input);
    expect(env.every((one) => Buffer.byteLength(one) < 128 * 1024)).toBe(true);
    expect(env.map((one) => Buffer.from(one.slice(one.indexOf("=") + 1)).toString()).join("")).toBe(input);
    expect(print).toBe(`printf '%s' "$CC_INPUT" "$CC_INPUT_2" "$CC_INPUT_3"`);
  });

  it("isn't put off by a character that arrives in two halves", async () => {
    const answer = Buffer.from("नमस्ते\n");
    expect((await verdictOf(printing(answer.subarray(0, 4), answer.subarray(4)), "नमस्ते"))?.verdict).toBe("passed");
  });

  it("compares a long answer whole, though it shows only the start", async () => {
    const answer = "y".repeat(200_000);
    const event = await verdictOf(printing(Buffer.from(answer)), answer);
    expect(event?.verdict).toBe("passed");
    expect(event?.stdout.endsWith("[output cut at 64 KB]")).toBe(true);
    expect((await verdictOf(printing(Buffer.from(answer)), `${answer}y`))?.verdict).toBe("failed");
  });

  it("compares output of any shape at once: the runner is everyone's", () => {
    const started = process.threadCpuUsage().user;
    expect(normalizeOutput(`${" ".repeat(64 * 1024)}x`)).toHaveLength(64 * 1024 + 1);
    expect(normalizeOutput(`${"\n".repeat(64 * 1024)}x`)).toHaveLength(64 * 1024 + 1);
    expect((process.threadCpuUsage().user - started) / 1000).toBeLessThan(1_000);
  });

  it("builds compiled languages once and runs the binary per test", () => {
    expect(judgePlanFor("a.cpp")).toEqual({ build: 'g++ -std=c++20 -O2 -Wall -o /tmp/cc-judge "$1"', run: "/tmp/cc-judge" });
    expect(judgePlanFor("sol.py")).toEqual({ run: 'python3 -u "$1"' });
    expect(judgePlanFor("notes.md")).toBeNull();
  });

  it("compares outputs the way online judges do", () => {
    expect(normalizeOutput("1 2 3  \n4\n\n\n")).toBe(normalizeOutput("1 2 3\n4"));
    expect(normalizeOutput("a\r\nb\r\n")).toBe("a\nb");
    expect(normalizeOutput("1 2")).not.toBe(normalizeOutput("1  2"));
    expect(normalizeOutput(" \t\n \n")).toBe("");
  });
});
