import { describe, expect, it } from "vitest";

import { isPipelinePath, pipelineHears, PipelineInput, PipelineStarts, PipelineStartsInput, sameStarts, startsProblem } from "./pipelines.js";
import { eventNamesOf } from "./room-events.js";

const none = { schedule: null, timezone: "UTC", commit: false, push: false, files: null, chat: null };
const starts = (more: Partial<PipelineStarts>): PipelineStarts => ({ ...none, ...more });

it("a pipeline is a YAML file right in the pipelines folder", () => {
  for (const path of ["pipelines/check.yaml", "pipelines/Nightly build.yml"]) expect(isPipelinePath(path)).toBe(true);
  for (const path of ["check.yaml", "pipelines/a/b.yaml", "pipelines/.x.yaml", "pipelines/../x.yaml", "pipelines/x.json", "/pipelines/x.yaml"]) expect(isPipelinePath(path)).toBe(false);
});

it("a browser can't say what started a run", () => {
  expect(PipelineInput.parse({ op: "start", path: "pipelines/a.yaml", trigger: "schedule", event: {} })).toEqual({ op: "start", path: "pipelines/a.yaml" });
});

describe("startsProblem", () => {
  it("takes a schedule, and anything that happens in the room", () => {
    for (const on of [{ schedule: "0 2 * * 1-5", timezone: "Asia/Kolkata" }, { commit: true }, { push: true }, { files: "src/**" }, { chat: "/build" }]) expect(startsProblem(starts(on))).toBeNull();
  });
  it("says what's wrong", () => {
    expect(startsProblem(starts({ schedule: "every day" }))).toMatch(/^on: schedule/);
    expect(startsProblem(starts({ schedule: "0 2 * * *", timezone: "Mars/Base" }))).toMatch(/timezone/);
    expect(startsProblem(starts({}))).toMatch(/doesn't say what starts it/);
    expect(PipelineStartsInput.safeParse({ enabled: true, path: "pipelines/a.yaml", on: none }).success).toBe(false);
    expect(PipelineStartsInput.safeParse({ enabled: false, path: "pipelines/a.yaml" }).success).toBe(true);
  });
});

describe("pipelineHears", () => {
  const file = (path: string, more = {}) => ({ path, kind: "file" as const, change: "changed" as const, ...more });
  it("each thing only when the file asks for it", () => {
    expect(pipelineHears(starts({ commit: true }), { event: "git.commit", data: { branch: "main" } })).toEqual({ trigger: "commit", data: { branch: "main" } });
    expect(pipelineHears(starts({ push: true }), { event: "git.commit" })).toBeNull();
    expect(pipelineHears(starts({ push: true }), { event: "repo.commit" })?.trigger).toBe("push");
  });
  it("files that match, and only those are passed on", () => {
    const heard = pipelineHears(starts({ files: "src/**, package.json" }), { event: "files.changed", files: [file("src/a.ts"), file("README.md")] });
    expect(heard).toEqual({ trigger: "files", data: { files: [file("src/a.ts")] } });
    expect(pipelineHears(starts({ files: "src/**" }), { event: "files.changed", files: [file("docs/a.md")] })).toBeNull();
  });
  it("a chat command, with what follows it", () => {
    expect(pipelineHears(starts({ chat: "/build" }), { event: "chat.message", data: { text: "/build web now" } })?.data).toMatchObject({ args: "web now" });
    expect(pipelineHears(starts({ chat: "/build" }), { event: "chat.message", data: { text: "/builder" } })).toBeNull();
  });
  it("never the end of a pipeline, or it could go round for ever", () => {
    expect(pipelineHears(starts({ commit: true, push: true, files: "**", chat: "a" }), { event: "pipeline.finished", data: { text: "a" } })).toBeNull();
  });
});

it("compares what counts", () => {
  expect(sameStarts(starts({ commit: true, timezone: "UTC" }), starts({ commit: true, timezone: "Asia/Kolkata" }))).toBe(true);
  expect(sameStarts(starts({ schedule: "0 2 * * *" }), starts({ schedule: "0 2 * * *", timezone: "Asia/Kolkata" }))).toBe(false);
  expect(sameStarts(null, starts({ commit: true }))).toBe(false);
});

it("a run that failed is heard by automations as finished and as failed", () => {
  expect(eventNamesOf({ event: "pipeline.finished", data: { failed: true } })).toEqual(["pipeline.finished", "pipeline.failed"]);
  expect(eventNamesOf({ event: "pipeline.finished", data: { failed: false } })).toEqual(["pipeline.finished"]);
});
