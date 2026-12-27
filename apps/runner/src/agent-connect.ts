/**
 * Connecting to the agent in a room's container over Docker's attach. Under load Docker sometimes never answers an attach, or opens a
 * connection that loses what's written to it (about 1 in 200 together, on Docker Desktop); a new one works at once. So a connection is only used once the agent
 * has answered on it, and another is tried when it hasn't.
 */
import type { AgentChannel } from "./agent-channel.js";

/** What the person waiting is told: it's a terminal's or a run's message. */
const NO_ANSWER = "The sandbox isn't answering. Try again in a moment.";

export const CONNECT = { tries: 3, openMs: 5_000, readyMs: 20_000, answerMs: 5_000 };

/** `open` attaches once. `start` starts the container, when it isn't up yet: after the first attach, or the agent's "ready" would be missed. */
export async function connectAgent(open: () => Promise<AgentChannel>, start: (() => Promise<void>) | null, again: (why: string) => void = () => {}, limits = CONNECT): Promise<AgentChannel> {
  let toStart = start;
  for (let tried = 1; ; tried++) {
    const agent = await openWithin(open, limits.openMs);
    let why = "Docker didn't answer";
    if (agent) {
      try {
        if (toStart) {
          const ready = agent.waitReady(limits.readyMs);
          // If the start fails, closing the agent rejects `ready` with nobody waiting on it: handled here, or Node takes the whole runner down.
          ready.catch(() => {});
          await toStart();
          toStart = null;
          // Its "ready" can be what was lost: asking settles it, unless the container has gone.
          await ready.catch((error: unknown) => {
            if (!agent.alive) throw error;
          });
        }
        await agent.request({ op: "ping" }, limits.answerMs);
        return agent;
      } catch (error) {
        const alive = agent.alive;
        agent.close();
        // It failed rather than stayed silent (the container didn't start, or stopped): a new connection wouldn't help.
        if (!alive || toStart) throw error;
        why = (error as Error).message;
      }
    }
    if (tried === limits.tries) throw new Error(NO_ANSWER);
    again(why);
  }
}

/** The connection, or null when it takes too long. One that opens after that is closed. */
async function openWithin(open: () => Promise<AgentChannel>, ms: number): Promise<AgentChannel | null> {
  let timer: NodeJS.Timeout | undefined;
  let late = false;
  const opening = open();
  opening.then((agent) => late && agent.close(), () => {});
  try {
    return await Promise.race([opening, new Promise<null>((resolve) => (timer = setTimeout(() => ((late = true), resolve(null)), ms)))]);
  } finally {
    clearTimeout(timer);
  }
}
