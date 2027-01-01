import type { JudgeCase, JudgeEvent } from "@codechatter/contracts";
import { PassThrough } from "node:stream";

import { JAIL, judgeStepsFor, ROOM_TOOLS_PATH, type RunContext } from "./plans.js";
import { exitCodeOnceEnded, type RoomSandbox } from "./sandbox.js";

const MAX_OUTPUT = 64 * 1024;
/** More than the longest answer a test can have (contracts' run.ts), so a long one is compared whole though it's shown cut. */
const MAX_COMPARED = 512 * 1024;
/** One setting of a program's can be 128 KB, and a character four bytes. */
const INPUT_PART = /[\s\S]{1,30000}/gu;

/**
 * How to judge a file: an optional build step (compiled languages build
 * once, not per test) and the command that runs one test. Both get the
 * file's path as "$1". `env` is the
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

/** A test's input for a program started without a stdin: the settings it travels in, several when it's long, and the command that prints them, byte for byte. */
export function handOver(input: string): { env: string[]; print: string } {
  const parts = input.match(INPUT_PART) ?? [""];
  const names = parts.map((_, index) => (index ? `CC_INPUT_${index + 1}` : "CC_INPUT"));
  return { env: parts.map((part, index) => `${names[index]}=${part}`), print: `printf '%s' ${names.map((name) => `"$${name}"`).join(" ")}` };
}

const shown = (text: string) => (text.length > MAX_OUTPUT ? `${text.slice(0, MAX_OUTPUT)}\n[output cut at 64 KB]` : text);

type ExecResult = { stdout: string; stderr: string; exitCode: number | null; timeMs: number };

/** One non-interactive exec: stdout and stderr separately (up to MAX_COMPARED), exit code, wall time. */
async function capture(sandbox: Pick<RoomSandbox, "exec">, script: string, path: string, env: string[]): Promise<ExecResult> {
  const started = Date.now();
  // No stdin at all: ending a hijacked stdin closes the whole connection, and the
  // input already travels in its settings (handOver).
  const handle = await sandbox.exec([JAIL, "sh", "-c", `umask 002; ${ROOM_TOOLS_PATH}${script}`, "cc-judge", path], { tty: false, env, stdin: false });
  const { stream } = handle;
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  handle.demux(stdout, stderr);
  const collect = (source: PassThrough) => {
    let text = "";
    // Decoded as a stream: a character can be in two chunks, and an answer in Hindi was wrong when one was.
    source.setEncoding("utf8").on("data", (chunk: string) => {
      if (text.length < MAX_COMPARED) text += chunk;
    });
    return () => text;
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
      yield { type: "compile-error", output: shown((built.stderr || built.stdout).trim()) };
      return;
    }
  }

  const seconds = Math.max(1, Math.ceil(timeLimitMs / 1000));
  let passed = 0;
  for (const [index, testCase] of cases.entries()) {
    const input = handOver(testCase.input);
    // timeout's KILL makes TLE unambiguous (exit 137).
    const result = await capture(sandbox, `${env}${input.print} | timeout -s KILL ${seconds}s ${plan.run}`, path, input.env);
    const timedOut = result.exitCode === 137 && result.timeMs >= seconds * 1000 - 200;
    let verdict: "passed" | "failed" | "error" | "timeout" | "ran";
    if (timedOut) verdict = "timeout";
    else if (result.exitCode !== 0) verdict = "error";
    else if (testCase.expected === undefined) verdict = "ran";
    else verdict = normalizeOutput(result.stdout) === normalizeOutput(testCase.expected) ? "passed" : "failed";
    if (verdict === "passed") passed += 1;
    yield { type: "case", index, verdict, stdout: shown(result.stdout), stderr: shown(result.stderr), exitCode: result.exitCode, timeMs: result.timeMs };
  }
  yield { type: "done", passed, total: cases.filter((c) => c.expected !== undefined).length };
}
