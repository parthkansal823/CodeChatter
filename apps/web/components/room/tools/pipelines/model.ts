/** What the Pipelines tool says and shows, with no React in it: a state in words, what starts a pipeline in words, how long things took, and which step to show first. */
import type { PipelineKept, PipelinePartState, PipelineRun, PipelineStageRun, PipelineStarts, PipelineWhen } from "@codechatter/contracts";

export const STATE_WORDS: Record<PipelinePartState, string> = {
  waiting: "Waiting",
  running: "Running",
  asking: "Waiting for a yes",
  succeeded: "Passed",
  warned: "Passed with warnings",
  failed: "Failed",
  stopped: "Stopped",
  lost: "Cut off",
  skipped: "Skipped",
};

/** The same for one step, where a warning is one thing: it failed, and its file says it may. */
export const stepWords = (state: PipelinePartState): string => (state === "warned" ? "Failed, but it may" : STATE_WORDS[state]);

/** "0.4 s", "12 s", "3 min 4 s", "1 h 2 min". */
export function took(ms: number): string {
  const seconds = Math.max(0, ms) / 1000;
  if (seconds < 9.95) return `${seconds.toFixed(1)} s`;
  const whole = Math.round(seconds);
  if (whole < 60) return `${whole} s`;
  const minutes = Math.floor(whole / 60);
  if (minutes < 60) return whole % 60 ? `${minutes} min ${whole % 60} s` : `${minutes} min`;
  return minutes % 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${Math.floor(minutes / 60)} h`;
}

/** How long a run, stage or step has gone on, or took. Nothing before it starts. */
export const tookFor = (part: { startedAt: number | null; finishedAt: number | null }, now: number): string | null => (part.startedAt ? took((part.finishedAt ?? now) - part.startedAt) : null);

const DAYS = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"];
const two = (value: string) => value.padStart(2, "0");

/** The schedules people write most, in words. Any other is shown as it's written. */
export function cronInWords(cron: string): string {
  const [minute = "", hour = "", day = "", month = "", weekday = ""] = cron.trim().split(/\s+/);
  const exact = /^\d{1,2}$/;
  const written = `at ${cron.trim()}`;
  if (month !== "*") return written;
  if (day === "*" && weekday === "*" && hour === "*") {
    const every = /^\*\/(\d{1,2})$/.exec(minute)?.[1];
    if (minute === "*" || every === "1") return "every minute";
    // Every 25 minutes isn't: cron starts again at each hour.
    if (every && 60 % Number(every) === 0) return `every ${Number(every)} minutes`;
    return exact.test(minute) ? `every hour at :${two(minute)}` : written;
  }
  if (!exact.test(minute) || !exact.test(hour)) return written;
  const at = `at ${two(hour)}:${two(minute)}`;
  if (day === "*") {
    if (weekday === "*") return `every day ${at}`;
    if (/^(1-5|mon-fri)$/i.test(weekday)) return `on weekdays ${at}`;
    const which = /^[0-7]$/.test(weekday) ? DAYS[Number(weekday) % 7] : DAYS.find((name) => name.slice(0, 3).toLowerCase() === weekday.toLowerCase());
    return which ? `on ${which} ${at}` : written;
  }
  return weekday === "*" && exact.test(day) ? `on day ${Number(day)} of each month ${at}` : written;
}

/** What starts a pipeline, one phrase each: "every day at 02:00 (UTC)", "after a commit in the sandbox". */
export function startsInWords(on: PipelineStarts): string[] {
  return [
    on.schedule ? `${cronInWords(on.schedule)} (${on.timezone})` : "",
    on.commit ? "after a commit in the sandbox" : "",
    on.push ? "after a commit to GitHub from this room" : "",
    on.files ? `when ${on.files.split(/[\n,]+/).map((each) => each.trim()).filter(Boolean).join(", ")} changes` : "",
    on.chat ? `when a chat message starts with ${on.chat}` : "",
  ].filter(Boolean);
}

const STARTED_WORDS: Record<Exclude<PipelineWhen[number], "passed" | "failed">, string> = {
  manual: "by hand",
  schedule: "on its schedule",
  commit: "by a commit",
  push: "by a commit to GitHub",
  files: "by files changing",
  chat: "from the chat",
  api: "from outside",
};

/** When a stage runs at all: "Only when started by a commit or from the chat", "Only if it failed". Null: always. */
export function whenInWords(when: PipelineWhen = []): string | null {
  const ended = when.filter((word) => word === "passed" || word === "failed");
  const started = when.flatMap((word) => (word === "passed" || word === "failed" ? [] : [STARTED_WORDS[word]]));
  const parts = [ended.length === 1 ? `if it ${ended[0]}` : "", started.length ? `when started ${started.join(" or ")}` : ""].filter(Boolean);
  // Asking for both ways of ending leaves out a run that was stopped.
  return parts.length ? `Only ${parts.join(", and ")}` : ended.length ? "Unless it was stopped" : null;
}

/** A step's name for the sandbox: where it is in the run. */
export const stepId = (stage: number, step: number): string => `${stage}-${step}`;
export type ShownStep = { id: string; stage: PipelineStageRun; step: PipelineStageRun["steps"][number] };

export function stepOf(run: PipelineRun, id: string | null): ShownStep | null {
  const [at, number] = (id ?? "").split("-").map(Number);
  const stage = run.stages[at ?? -1];
  const step = stage?.steps[number ?? -1];
  return id && stage && step ? { id, stage, step } : null;
}

/** The step someone opening a run wants to see: the one going on, else what failed or ended it, else what it warns about, else the last that did anything. */
export function stepToShow(run: PipelineRun): ShownStep | null {
  const all = run.stages.flatMap((stage, at) => stage.steps.map((step, number): ShownStep => ({ id: stepId(at, number), stage, step })));
  return (
    all.find(({ step }) => step.state === "running") ??
    all.find(({ step }) => step.state === "failed") ??
    all.find(({ step }) => step.state === "lost" || step.state === "stopped") ??
    all.find(({ step }) => step.state === "warned") ??
    all.findLast(({ step }) => step.startedAt !== null) ??
    null
  );
}

/** The steps that kept files, or were to. */
export const keptBy = (run: PipelineRun): { id: string; name: string; kept: PipelineKept }[] =>
  run.stages.flatMap((stage, at) => stage.steps.flatMap((step, number) => (step.kept ? [{ id: stepId(at, number), name: step.name, kept: step.kept }] : [])));

/** The stage that's asking, and where it is. */
export function askingStage(run: PipelineRun): { at: number; stage: PipelineStageRun } | null {
  const at = run.stages.findIndex((stage) => stage.state === "asking");
  return at < 0 ? null : { at, stage: run.stages[at]! };
}

const MOST_ERROR_CHARS = 6000;
/** What the AI is asked about a step that failed. The end of the output is where the error is. */
export function whyItFailed(pipeline: string, { stage, step }: Pick<ShownStep, "stage" | "step">, output: string): string {
  const end = output.trimEnd().slice(-MOST_ERROR_CHARS);
  const called = step.name === stage.name ? `"${stage.name}"` : `"${step.name}" in the stage "${stage.name}"`;
  return [`The step ${called} of our pipeline "${pipeline}" failed${step.message ? `: ${step.message}` : "."} Why, and how do I fix it?`, "", "Its command:", "```sh", step.run.trim().slice(0, 2000), "```", "", end ? "The end of its output:" : "It printed nothing.", ...(end ? ["```", end, "```"] : [])].join("\n");
}
