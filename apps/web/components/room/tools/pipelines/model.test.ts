import type { PipelineRun, PipelineStageRun, PipelineStepRun } from "@codechatter/contracts";
import assert from "node:assert/strict";
import { test } from "node:test";

import { askingStage, cronInWords, keptBy, startsInWords, stepOf, stepToShow, took, tookFor, whenInWords, whyItFailed } from "./model";

const step = (name: string, state: PipelineStepRun["state"], more: Partial<PipelineStepRun> = {}): PipelineStepRun => ({ name, run: `run ${name}`, optional: false, state, startedAt: state === "waiting" || state === "skipped" ? null : 1000, finishedAt: null, tries: 1, message: null, ...more });
const stage = (name: string, state: PipelineStageRun["state"], steps: PipelineStepRun[], more: Partial<PipelineStageRun> = {}): PipelineStageRun => ({ name, ask: null, answer: null, last: false, state, startedAt: 1000, finishedAt: null, steps, ...more });
const run = (...stages: PipelineStageRun[]): PipelineRun => ({ id: "20261227-101500-a1b2c3", path: "pipelines/check.yaml", name: "Check", state: "running", by: "Asha", trigger: "manual", queuedAt: 1000, startedAt: 1000, finishedAt: null, message: null, stopping: null, stages });

test("says how long things took", () => {
  assert.deepEqual([0, 420, 9_940, 9_960, 59_400, 59_600, 184_000, 3_600_000, 3_725_000].map(took), ["0.0 s", "0.4 s", "9.9 s", "10 s", "59 s", "1 min", "3 min 4 s", "1 h", "1 h 2 min"]);
  // A sandbox's clock can be a little ahead of the browser's.
  assert.equal(took(-300), "0.0 s");
  assert.equal(tookFor({ startedAt: null, finishedAt: null }, 5000), null);
  assert.equal(tookFor({ startedAt: 1000, finishedAt: null }, 3000), "2.0 s");
  assert.equal(tookFor({ startedAt: 1000, finishedAt: 2000 }, 9000), "1.0 s");
});

test("puts the schedules people write in words, and shows any other as it is", () => {
  const words: Record<string, string> = {
    "0 2 * * *": "every day at 02:00",
    "30 9 * * 1-5": "on weekdays at 09:30",
    "0 9 * * MON-FRI": "on weekdays at 09:00",
    "0 18 * * 5": "on Fridays at 18:00",
    "0 18 * * 7": "on Sundays at 18:00",
    "0 18 * * sun": "on Sundays at 18:00",
    "5 4 1 * *": "on day 1 of each month at 04:05",
    "*/15 * * * *": "every 15 minutes",
    "* * * * *": "every minute",
    "5 * * * *": "every hour at :05",
    // Not every 25 minutes: it starts again at each hour.
    "*/25 * * * *": "at */25 * * * *",
    "0 9,17 * * *": "at 0 9,17 * * *",
    "0 9 * 6 *": "at 0 9 * 6 *",
    "0 9 13 * 5": "at 0 9 13 * 5",
  };
  for (const [cron, expected] of Object.entries(words)) assert.equal(cronInWords(cron), expected);
});

test("says everything that starts a pipeline", () => {
  assert.deepEqual(startsInWords({ schedule: "0 2 * * *", timezone: "Asia/Kolkata", commit: true, push: true, files: "src/**\n*.py", chat: "/check" }), [
    "every day at 02:00 (Asia/Kolkata)",
    "after a commit in the sandbox",
    "after a commit to GitHub from this room",
    "when src/**, *.py changes",
    "when a chat message starts with /check",
  ]);
  assert.deepEqual(startsInWords({ schedule: null, timezone: "UTC", commit: false, push: false, files: null, chat: null }), []);
});

test("shows the step that matters: what's running, then what failed the run, then the last that ran", () => {
  assert.equal(stepToShow(run(stage("Install", "succeeded", [step("npm", "succeeded")]), stage("Check", "running", [step("Lint", "failed"), step("Types", "running")])))?.id, "1-1");
  assert.equal(stepToShow(run(stage("Check", "failed", [step("Style", "warned", { optional: true }), step("Types", "failed")]), stage("Tidy up", "succeeded", [step("rm", "succeeded")], { last: true })))?.id, "0-1");
  assert.equal(stepToShow(run(stage("Check", "warned", [step("Style", "warned", { optional: true })]), stage("Build", "succeeded", [step("build", "succeeded")])))?.id, "0-0");
  assert.equal(stepToShow(run(stage("A", "succeeded", [step("a", "succeeded")]), stage("B", "succeeded", [step("b", "succeeded")]), stage("C", "skipped", [step("c", "skipped")])))?.id, "1-0");
  assert.equal(stepToShow(run(stage("A", "waiting", [step("a", "waiting")]))), null);
});

test("says when a stage runs, if it isn't always", () => {
  assert.equal(whenInWords(undefined), null);
  assert.equal(whenInWords([]), null);
  assert.equal(whenInWords(["commit", "chat"]), "Only when started by a commit or from the chat");
  assert.equal(whenInWords(["failed"]), "Only if it failed");
  assert.equal(whenInWords(["failed", "schedule"]), "Only if it failed, and when started on its schedule");
  assert.equal(whenInWords(["passed", "failed"]), "Unless it was stopped");
});

test("lists what steps kept, and why one has nothing", () => {
  const kept = { files: 2, bytes: 10, problem: null };
  const none = { files: 0, bytes: 0, problem: "There was nothing to keep at dist." };
  assert.deepEqual(keptBy(run(stage("A", "succeeded", [step("a", "succeeded"), step("b", "succeeded", { kept })]), stage("C", "succeeded", [step("c", "succeeded", { kept: none })]))), [
    { id: "0-1", name: "b", kept },
    { id: "1-0", name: "c", kept: none },
  ]);
});

test("finds a chosen step, and the stage that asks", () => {
  const asked = run(stage("A", "succeeded", [step("a", "succeeded")]), stage("Deploy", "asking", [step("deploy", "waiting")], { ask: "Deploy it?" }));
  assert.equal(stepOf(asked, "0-0")?.step.name, "a");
  for (const id of [null, "", "0", "0-7", "9-0", "x-y"]) assert.equal(stepOf(asked, id), null);
  assert.equal(askingStage(asked)?.at, 1);
  assert.equal(askingStage(run(stage("A", "running", [step("a", "running")]))), null);
});

test("asks the AI with the command, and the end of a long output", () => {
  const failed = step("Types", "failed", { message: "It ended with exit code 2." });
  const text = whyItFailed("Check", { stage: stage("Check", "failed", [failed]), step: failed }, `${"noise\n".repeat(5000)}error TS2322: oops\n`);
  assert.match(text, /"Types" in the stage "Check" of our pipeline "Check" failed: It ended with exit code 2\. Why/);
  assert.match(text, /run Types/);
  assert.match(text, /error TS2322: oops\n```$/);
  assert.ok(text.length < 12_000, "a message can have 12,000 characters");
  assert.match(whyItFailed("Check", { stage: stage("Types", "failed", [failed]), step: failed }, "  \n"), /The step "Types" of our[\s\S]*It printed nothing\.$/);
});
