/**
 * How long each room's sandbox has been up, for its organisation's Usage page. The runner looks once a minute (room-session.ts), so the hours are right to
 * about a minute a start; every few minutes they go to the API (apps/api/src/orgs/usage-reports.controller.ts), which knows whose room it is. A report the
 * API couldn't take is kept and sent again under the same id, so nothing is lost while it's down and nothing is counted twice.
 * An organisation can limit its hours a month: the API is asked before a stopped sandbox starts (askToStart).
 */
import { randomUUID } from "node:crypto";

import { signServiceToken } from "@codechatter/auth/service-token";
import { RoomCode, SandboxStartAnswer, type SandboxHoursReport } from "@codechatter/contracts";

import { log, messageOf } from "./log.js";
import { SandboxUnavailableError } from "./sandbox.js";

/** A look this late means the machine slept: the sandboxes slept with it. */
const LONGEST_GAP_MS = 5 * 60_000;
const SEND_EVERY_MS = 5 * 60_000;
/** The API takes this many rooms at once; more go in the next report. */
const ROOMS_A_REPORT = 1000;

export type SendReport = (report: SandboxHoursReport, timeoutMs: number) => Promise<void>;

export class SandboxHours {
  private readonly up = new Map<string, number>();
  private report: SandboxHoursReport | null = null;
  private sending = false;
  private lastSent: number;

  constructor(
    private readonly send: SendReport,
    private lastLook = Date.now(),
  ) {
    this.lastSent = lastLook;
  }

  /** The rooms whose sandbox runs now: each has been up since the last look. */
  look(rooms: Iterable<string>, now = Date.now()): void {
    const since = now - this.lastLook;
    this.lastLook = now;
    if (since <= 0 || since > LONGEST_GAP_MS) return;
    for (const room of new Set(rooms)) if (RoomCode.safeParse(room).success) this.up.set(room, (this.up.get(room) ?? 0) + since);
  }

  /** Send what's been counted, when it's time. */
  async sendDue(now = Date.now()): Promise<void> {
    if (now - this.lastSent >= SEND_EVERY_MS) await this.flush(now);
  }

  async flush(now = Date.now(), timeoutMs = 10_000): Promise<void> {
    if (this.sending) return;
    if (!this.report) {
      const rooms = [...this.up].slice(0, ROOMS_A_REPORT).map(([room, ms]) => ({ room, ms }));
      if (rooms.length === 0) return;
      for (const { room } of rooms) this.up.delete(room);
      this.report = { id: randomUUID(), day: new Date(now).toISOString().slice(0, 10), rooms };
    }
    this.sending = true;
    this.lastSent = now;
    try {
      await this.send(this.report, timeoutMs);
      this.report = null;
    } catch (error) {
      log.warn(`sandbox hours not sent to the API, trying again later: ${String(error)}`);
    } finally {
      this.sending = false;
    }
  }
}

type Api = { apiUrl: string; secret: string };
const authorization = (settings: Api) => `Bearer ${signServiceToken(settings.secret, { aud: "api", sub: "runner" }, 60)}`;

/**
 * Throws when this room's sandbox may not start now, in the API's words. An API that can't be asked stops nobody: the limit is there to
 * keep a month's costs down, and the hours are counted all the same.
 */
export async function askToStart(settings: Api, roomId: string, timeoutMs = 5_000): Promise<void> {
  let refusal: string | null = null;
  try {
    const answer = await fetch(`${settings.apiUrl}/api/internal/usage/sandboxes/${encodeURIComponent(roomId)}`, { headers: { authorization: authorization(settings) }, signal: AbortSignal.timeout(timeoutMs) });
    if (!answer.ok) throw new Error(`the API answered ${answer.status}`);
    refusal = SandboxStartAnswer.parse(await answer.json()).refusal;
  } catch (error) {
    log.warn(`room ${roomId}: starting its sandbox without asking about its organisation's hours: ${messageOf(error)}`);
  }
  if (refusal !== null) throw new SandboxUnavailableError(refusal);
}

export function sendToApi(settings: Api): SendReport {
  return async (report, timeoutMs) => {
    const answer = await fetch(`${settings.apiUrl}/api/internal/usage/sandboxes`, {
      method: "POST",
      headers: { authorization: authorization(settings), "content-type": "application/json" },
      body: JSON.stringify(report),
      signal: AbortSignal.timeout(timeoutMs),
    });
    // Refused for good (another version's report): sending it again can't help.
    if (answer.status === 400) return log.warn("the API refused a report of sandbox hours");
    if (!answer.ok) throw new Error(`the API answered ${answer.status}`);
  };
}
