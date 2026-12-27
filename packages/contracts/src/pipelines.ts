/**
 * Pipelines: stages and steps in a file of the room (pipelines/check.yaml), run in its sandbox by hand, on a schedule, or when something happens in the
 * room, as Jenkins does. The sandbox reads the files and runs them (sandbox/image/pipeline.py), so there's one reader of the format; public/schemas/pipeline.json
 * helps people write it. What starts one by itself is kept by the API once someone turns it on (apps/api/src/pipelines).
 */
import { z } from "zod";

import { CHAT_EVENT, chatCommandOf, matchesPaths, pathsProblem, startsWithProblem, type QueuedRoomEvent } from "./room-events.js";
import { scheduleProblem, type Schedule } from "./schedule.js";

export const PIPELINES_FOLDER = "pipelines";
/** How many pipelines of a room can start by themselves. */
export const MOST_PIPELINE_STARTS = 10;

export const PipelinePath = z.string().max(255).regex(/^pipelines\/[^/.][^/]*\.ya?ml$/, "A pipeline is a .yaml file in the pipelines folder.");
export const isPipelinePath = (path: string): boolean => PipelinePath.safeParse(path).success;
export const PipelineRunId = z.string().regex(/^\d{8}-\d{6}-[0-9a-f]{6}$/, "That isn't a run.");
/** The stage and the step in it, each from 0. */
export const PipelineStepId = z.string().regex(/^\d{1,2}-\d{1,2}$/, "That isn't a step.");

/** What started a run. Everything but "manual" comes from the API, never from a browser. */
export const PIPELINE_TRIGGERS = ["manual", "schedule", "commit", "push", "files", "chat", "api"] as const;
export type PipelineTrigger = (typeof PIPELINE_TRIGGERS)[number];

const others = [
  /** The room's pipelines, read from their files. */
  z.object({ op: z.literal("list") }),
  /** What's running and waiting. */
  z.object({ op: z.literal("status") }),
  z.object({ op: z.literal("runs"), path: PipelinePath.optional() }),
  z.object({ op: z.literal("run"), id: PipelineRunId }),
  /** A step's output from a byte on; without `from`, its end. */
  z.object({ op: z.literal("log"), id: PipelineRunId, step: PipelineStepId, from: z.number().int().min(0).optional() }),
  z.object({ op: z.literal("stop"), id: PipelineRunId }),
  /** Yes or no to a stage that asks. */
  z.object({ op: z.literal("answer"), id: PipelineRunId, stage: z.number().int().min(0).max(99), yes: z.boolean() }),
] as const;
export const PipelineInput = z.discriminatedUnion("op", [z.object({ op: z.literal("start"), path: PipelinePath }), ...others]);
export type PipelineInput = z.infer<typeof PipelineInput>;
/** What the API asks of the runner: the same, with what started it. */
export const PipelineRunnerInput = z.discriminatedUnion("op", [
  z.object({ op: z.literal("start"), path: PipelinePath, trigger: z.enum(PIPELINE_TRIGGERS).default("manual"), event: z.record(z.string(), z.unknown()).optional() }),
  ...others,
]);
export type PipelineRunnerInput = z.infer<typeof PipelineRunnerInput>;

/** `on` in a pipeline's file: what starts it, once it's turned on. */
export const PipelineStarts = z
  .object({
    schedule: z.string().trim().min(1).max(100).nullable(),
    timezone: z.string().trim().min(1).max(64),
    commit: z.boolean(),
    push: z.boolean(),
    files: z.string().trim().min(1).max(500).nullable(),
    chat: z.string().trim().min(1).max(100).nullable(),
  })
  .superRefine((starts, context) => {
    const problem = startsProblem(starts);
    if (problem) context.addIssue({ code: "custom", message: problem });
  });
export type PipelineStarts = z.infer<typeof PipelineStarts>;

export const pipelineSchedule = (starts: Pick<PipelineStarts, "schedule" | "timezone">): Schedule | null => (starts.schedule ? { cron: starts.schedule, timezone: starts.timezone } : null);

/** Why nothing could start a pipeline this way, or null. */
export function startsProblem(starts: { schedule: string | null; timezone: string; commit: boolean; push: boolean; files: string | null; chat: string | null }): string | null {
  const schedule = pipelineSchedule(starts);
  if (schedule) {
    const problem = scheduleProblem(schedule);
    if (problem) return `on: schedule. ${problem}`;
  }
  const files = starts.files ? pathsProblem(starts.files) : null;
  if (files) return `on: files. ${files}`;
  const chat = starts.chat ? startsWithProblem(starts.chat) : null;
  if (chat) return `on: chat. ${chat}`;
  if (!starts.schedule && !starts.commit && !starts.push && !starts.files && !starts.chat) return "The file doesn't say what starts it.";
  return null;
}

/** Two pipelines' starts say the same. */
export const sameStarts = (a: PipelineStarts | null, b: PipelineStarts | null): boolean =>
  a === b || Boolean(a && b && a.schedule === b.schedule && (!a.schedule || a.timezone === b.timezone) && a.commit === b.commit && a.push === b.push && a.files === b.files && a.chat === b.chat);

/** Whether something that happened in the room starts it, as what, and what its steps are told of it. */
export function pipelineHears(starts: PipelineStarts, event: Pick<QueuedRoomEvent, "event" | "files" | "data">): { trigger: PipelineTrigger; data: Record<string, unknown> } | null {
  if (event.event === "git.commit" && starts.commit) return { trigger: "commit", data: event.data ?? {} };
  if (event.event === "repo.commit" && starts.push) return { trigger: "push", data: event.data ?? {} };
  if (event.event === "files.changed" && starts.files) {
    // As for automations: a folder renamed, moved or deleted takes its files with it; one just made changes none.
    const files = (event.files ?? []).filter((file) => matchesPaths(file.path, starts.files!, file.kind === "folder" && file.change !== "added" && file.change !== "restored" ? "folder" : "file"));
    return files.length ? { trigger: "files", data: { files } } : null;
  }
  if (event.event === CHAT_EVENT && starts.chat) {
    const command = chatCommandOf(String(event.data?.text ?? ""), starts.chat);
    return command ? { trigger: "chat", data: { ...event.data, args: command.args } } : null;
  }
  return null;
}

/** `on` in words: "On weekdays at 02:00" is the schedule's own business; this says which kinds there are. */
export const PIPELINE_TRIGGER_WORDS: Record<PipelineTrigger, string> = {
  manual: "by hand",
  schedule: "on its schedule",
  commit: "by a commit",
  push: "by a push",
  files: "by files changing",
  chat: "from the chat",
  api: "from outside, with a token",
};

export type PipelineState = "waiting" | "running" | "asking" | "succeeded" | "warned" | "failed" | "stopped" | "lost";
export type PipelinePartState = PipelineState | "skipped";
export type PipelineRunSummary = {
  id: string;
  path: string;
  name: string;
  state: PipelineState;
  by: string | null;
  trigger: PipelineTrigger;
  queuedAt: number;
  startedAt: number | null;
  finishedAt: number | null;
  message: string | null;
};
/** What a step kept, as a zip. `problem`: why there's nothing. */
export type PipelineKept = { files: number; bytes: number; problem: string | null };
export type PipelineStepRun = {
  name: string;
  run: string;
  optional: boolean;
  state: PipelinePartState;
  startedAt: number | null;
  finishedAt: number | null;
  tries: number;
  message: string | null;
  /** Missing on runs from before steps could keep files. */
  kept?: PipelineKept | null;
};
/** When a stage runs at all: how the run was started, and, under `finally`, how it went. Empty: always. */
export type PipelineWhen = (PipelineTrigger | "passed" | "failed")[];
export type PipelineStageRun = {
  name: string;
  when?: PipelineWhen;
  /** What someone has to say yes to before it goes on. */
  ask: string | null;
  answer: { yes: boolean; by: string; at: number } | null;
  /** Under `finally`: runs whatever happened before. */
  last: boolean;
  state: PipelinePartState;
  startedAt: number | null;
  finishedAt: number | null;
  steps: PipelineStepRun[];
};
export type PipelineRun = PipelineRunSummary & { stopping: string | null; stages: PipelineStageRun[] };
export type PipelineFile = {
  path: string;
  name: string;
  /** Why it can't be run. */
  problem: string | null;
  on: PipelineStarts | null;
  stages: { name: string; when?: PipelineWhen; ask: string | null; last: boolean; steps: { name: string; run: string; optional: boolean }[] }[];
  last: PipelineRunSummary | null;
};
export type PipelineList = { pipelines: PipelineFile[]; more: number };
export type PipelineStatus = { running: PipelineRun | null; waiting: PipelineRunSummary[]; last: PipelineRunSummary | null };
export type PipelineLog = { text: string; from: number; next: number; size: number };
export const pipelineIsOver = (state: PipelineState): boolean => state !== "waiting" && state !== "running" && state !== "asking";

/** Turning a pipeline's own starts on or off, with what its file says. */
export const PipelineStartsInput = z.discriminatedUnion("enabled", [z.object({ enabled: z.literal(true), path: PipelinePath, on: PipelineStarts }), z.object({ enabled: z.literal(false), path: PipelinePath })]);
export type PipelineStartsInput = z.infer<typeof PipelineStartsInput>;
export type PipelineStartsView = {
  path: string;
  enabled: boolean;
  on: PipelineStarts;
  by: string | null;
  nextRunAt: number | null;
  lastRunAt: number | null;
  /** Why it was turned off by itself, or didn't start the last time. */
  problem: string | null;
};
