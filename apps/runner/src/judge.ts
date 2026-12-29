import type { JudgeCase, JudgeEvent } from "@codechatter/contracts";
import { PassThrough } from "node:stream";

import { JAIL, judgeStepsFor, ROOM_TOOLS_PATH, type RunContext } from "./plans.js";
import { exitCodeOnceEnded, type RoomSandbox } from "./sandbox.js";

const MAX_OUTPUT = 64 * 1024;

/**
 * How to judge a file: an optional build step (compiled languages build
 * once, not per test) and the command that runs one test. Both get the
 * file's path as "$1"; the test's input arrives in $CC_INPUT. `env` is the
 * room's .env, for both.
 */
export type JudgePlan = { build?: string; run: string; env?: string };

/** Same languages and commands as Run (plans.ts), with the judge's own binary. */
export const judgePlanFor = (path: string, context?: RunContext): JudgePlan | null => judgeStepsFor(path, context);

/** `text` without these characters at its end. A pattern like / +$/ starts over at every one of them when something else comes last: a line of spaces would hold up the runner for seconds. */
export function trimEndOf(text: string, characters: string): string {
  let end = text.length;
  while (end > 0 && characters.includes(text[end - 1]!)) end--;
  return text.slice(0, end);
}

/** Compare like online judges do: trailing spaces on each line and trailing blank lines don't matter. */
export function normalizeOutput(text: string): string {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  return trimEndOf(lines.map((line) => trimEndOf(line, " \t")).join("\n"), "\n");
}

type ExecResult = { stdout: string; stderr: string; exitCode: number | null; timeMs: number };

/** One non-interactive exec: stdout and stderr captured separately (capped), exit code, wall time. */
async function capture(sandbox: Pick<RoomSandbox, "exec">, script: string, path: string, env: string[]): Promise<ExecResult> {
  const started = Date.now();
  // No stdin at all: ending a hijacked stdin closes the whole connection, and the
  // input already travels in $CC_INPUT.
  const handle = await sandbox.exec([JAIL, "sh", "-c", `umask 002; ${ROOM_TOOLS_PATH}${script}`, "cc-judge", path], { tty: false, env, stdin: false });
  const { stream } = handle;
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  handle.demux(stdout, stderr);
  const collect = (source: PassThrough) => {
    let text = "";
    source.on("data", (chunk: Buffer) => {
      if (text.length < MAX_OUTPUT) text += chunk.toString("utf8");
    });
    return () => (text.length > MAX_OUTPUT ? `${text.slice(0, MAX_OUTPUT)}\n[output cut at 64 KB]` : text);
  };
  const out = collect(stdout);
  const err = collect(stderr);
  await new Promise<void>((resolve) => {
    stream.on("end", resolve);
    stream.on("close", resolve);
    stream.on("error", () => resolve());
  });
  const timeMs = Date.now() - started;
  return { stdout: out(), stderr: err(), exitCode: await exitCodeOnceEnded(handle), timeMs };
}

/**
 * Run every test case against a file in the room's sandbox and report each
 * verdict as it finishes. Cases without an expected output just show what
 * the program printed ("custom input").
 */
export async function* judge(sandbox: Pick<RoomSandbox, "exec">, path: string, cases: JudgeCase[], timeLimitMs: number, context?: RunContext): AsyncGenerator<JudgeEvent> {
  const plan = judgePlanFor(path, context);
  if (!plan) {
    yield { type: "error", message: `CodeChatter can't test ${path} yet.` };
    return;
  }
  const env = plan.env ?? "";
  if (plan.build) {
    yield { type: "compiling" };
    const built = await capture(sandbox, env + plan.build, path, []);
    if (built.exitCode !== 0) {
      yield { type: "compile-error", output: (built.stderr || built.stdout).trim() };
      return;
    }
  }

  const seconds = Math.max(1, Math.ceil(timeLimitMs / 1000));
  let passed = 0;
  for (const [index, testCase] of cases.entries()) {
    // printf keeps the input byte for byte; timeout's KILL makes TLE unambiguous (exit 137).
    const result = await capture(sandbox, `${env}printf '%s' "$CC_INPUT" | timeout -s KILL ${seconds}s ${plan.run}`, path, [`CC_INPUT=${testCase.input}`]);
    const timedOut = result.exitCode === 137 && result.timeMs >= seconds * 1000 - 200;
    let verdict: "passed" | "failed" | "error" | "timeout" | "ran";
    if (timedOut) verdict = "timeout";
    else if (result.exitCode !== 0) verdict = "error";
    else if (testCase.expected === undefined) verdict = "ran";
    else verdict = normalizeOutput(result.stdout) === normalizeOutput(testCase.expected) ? "passed" : "failed";
    if (verdict === "passed") passed += 1;
    yield { type: "case", index, verdict, stdout: result.stdout, stderr: result.stderr, exitCode: result.exitCode, timeMs: result.timeMs };
  }
  yield { type: "done", passed, total: cases.filter((c) => c.expected !== undefined).length };
}
