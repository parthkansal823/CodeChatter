import { signServiceToken } from "@codechatter/auth/service-token";
import type { AgentEvent, PipelineEventData, PipelineRun } from "@codechatter/contracts";

import { log } from "./log.js";

/**
 * Room events the runner sees for automations: how a pipeline's run ended, and commits made in the sandbox's git, which the agent reads from its reflog (sandbox/agent/src/git-log.ts), sent
 * to the API (apps/api/src/automations/room-events.controller.ts) to be queued with the rest. Nothing waits for it: a commit isn't held up by automations.
 */
export function sendCommits(settings: { apiUrl: string; secret: string }, roomId: string, event: Extract<AgentEvent, { ev: "git" }>): void {
  send(settings, roomId, { event: "git.commit", branch: event.branch, commits: event.commits.slice(-20) }, "its commits");
}

/** A pipeline's run has ended (pipelines.ts), for automations, and to tell whoever turned it on when it failed. */
export function sendPipelineEnd(settings: { apiUrl: string; secret: string }, roomId: string, run: PipelineRun): void {
  const { id, path, name, state, message, trigger, by } = run;
  const data: PipelineEventData = { id, path, name, state, failed: state === "failed" || state === "lost", message, trigger, startedBy: by, durationMs: run.startedAt && run.finishedAt ? run.finishedAt - run.startedAt : 0 };
  send(settings, roomId, { event: "pipeline.finished", ...data }, "how a pipeline ended");
}

function send(settings: { apiUrl: string; secret: string }, roomId: string, body: Record<string, unknown>, what: string): void {
  const token = signServiceToken(settings.secret, { aud: "api", sub: roomId }, 120);
  void fetch(`${settings.apiUrl}/api/internal/automations/events`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  })
    .then((answer) => {
      if (!answer.ok) log.warn(`room ${roomId}: the API didn't take ${what} (${answer.status})`);
    })
    .catch((error: unknown) => log.warn(`room ${roomId}: ${what} not sent to the API: ${String(error)}`));
}
