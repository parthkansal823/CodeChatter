/**
 * Pipelines that start by themselves: on a schedule, or when something happens in the room (a commit, a push, files changing, a chat message). What starts one
 * is written in its file (`on`), and counts once someone who may run the room's code turns it on: what the file said then is kept in the room's settings, one
 * entry each, so the API can see to it while the sandbox sleeps. Every run answers with what the file says now, and the next goes by that.
 */
import {
  dueRun,
  MOST_PIPELINE_STARTS,
  nextRun,
  pipelineHears,
  pipelineSchedule,
  sameStarts,
  startsProblem,
  type PipelineEventData,
  type PipelineStarts,
  type PipelineStartsInput,
  type PipelineStartsView,
  type PipelineTrigger,
  type QueuedRoomEvent,
} from "@codechatter/contracts";
import { ConflictException, ForbiddenException, HttpException, Inject, Injectable, Logger } from "@nestjs/common";
import type { Redis } from "ioredis";

import { RateLimiter } from "../ai/rate-limit.js";
import { RoomLines } from "../common/room-lines.js";
import { VALKEY } from "../infra/tokens.js";
import { NotificationsService } from "../notifications/notifications.service.js";
import { RoomsRepository } from "../rooms/rooms.repository.js";
import { RoomsService } from "../rooms/rooms.service.js";
import { RunnerClient } from "../runner/runner.client.js";

const STARTS = "pipelineStarts";
/** When each last ran and how, kept apart, so a run doesn't undo a change someone's just made. */
const LAST = "pipelineStartRuns";
const SCHEDULE = { id: "schedule", name: "Its schedule" };
const CLAIM_SECONDS = 24 * 60 * 60;
/** How many rooms' sandboxes are asked at once: each can take a while to answer. */
const ROOMS_AT_ONCE = 25;
/** What the sandbox says when a pipeline can't run until someone changes it. */
const STOPS_IT = ["isn't in the room any more"];

type Stored = { path: string; enabled: boolean; on: PipelineStarts; by: string | null; enabledAt: number; problem?: string | null };
/** `slot`: the time on the schedule the last run was for. `failing`: it failed, and whoever turned it on has been told. */
type Last = { at: number | null; slot?: number; problem?: string | null; failing?: boolean };
type Room = { id: string; kind: string; settings: unknown };
export type StartsChange = { orgId: string; view: PipelineStartsView };

function entries<T>(settings: unknown, key: string): Record<string, T> {
  const value = (settings as Record<string, unknown> | null)?.[key];
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, T>) : {};
}

@Injectable()
export class PipelineStartsService {
  private readonly logger = new Logger("Pipelines");
  private readonly limiter: RateLimiter;
  private readonly lines = new RoomLines(ROOMS_AT_ONCE);

  constructor(
    private readonly rooms: RoomsService,
    private readonly repository: RoomsRepository,
    private readonly runner: RunnerClient,
    private readonly notifications: NotificationsService,
    @Inject(VALKEY) private readonly redis: Redis,
  ) {
    // Files are only sent once people stop typing, so more than this is one setting itself off again and again.
    this.limiter = new RateLimiter(redis, { limit: 10, windowSeconds: 60, prefix: "pipelines:event" });
  }

  /** Running the room's code is what it does, so it takes the same right; an interview isn't the place for it. */
  private async room(roomId: string, userId: string) {
    const { room } = await this.rooms.require(roomId, userId, "code.run");
    if (room.kind === "interview") throw new ForbiddenException("This isn't available in an interview.");
    return room;
  }

  /** Whether any of a room's pipelines is turned on. */
  has(settings: unknown): boolean {
    return Object.keys(entries(settings, STARTS)).length > 0;
  }

  private view(stored: Stored, last: Last | undefined): PipelineStartsView {
    const schedule = pipelineSchedule(stored.on);
    let nextRunAt: number | null = null;
    if (stored.enabled && schedule) {
      try {
        nextRunAt = nextRun(schedule.cron, schedule.timezone, Math.max(Date.now(), last?.slot ?? 0));
      } catch {
        nextRunAt = null;
      }
    }
    return { path: stored.path, enabled: stored.enabled, on: stored.on, by: stored.by, nextRunAt, lastRunAt: last?.at ?? null, problem: stored.problem ?? last?.problem ?? null };
  }

  async list(roomId: string, userId: string): Promise<PipelineStartsView[]> {
    const { settings } = await this.room(roomId, userId);
    const last = entries<Last>(settings, LAST);
    return Object.values(entries<Stored>(settings, STARTS)).map((stored) => this.view(stored, last[stored.path]));
  }

  async set(roomId: string, person: { id: string; name: string }, input: PipelineStartsInput): Promise<StartsChange> {
    const room = await this.room(roomId, person.id);
    const all = entries<Stored>(room.settings, STARTS);
    const before = all[input.path];
    const last = entries<Last>(room.settings, LAST)[input.path];
    if (!input.enabled) {
      if (!before) throw new ConflictException("That pipeline isn't turned on.");
      // Gone rather than kept as off: what starts it is in its file.
      await this.repository.setSettingEntry(roomId, STARTS, input.path, null);
      await this.repository.setSettingEntry(roomId, LAST, input.path, null);
      return { orgId: room.orgId, view: this.view({ ...before, enabled: false, problem: null }, undefined) };
    }
    if (!before?.enabled && Object.values(all).filter((one) => one.enabled).length >= MOST_PIPELINE_STARTS) throw new ConflictException(`A room can have ${MOST_PIPELINE_STARTS} pipelines turned on. Turn one off first.`);
    // From now on: nothing it would have run before is made up.
    const next: Stored = { path: input.path, enabled: true, on: input.on, by: person.id, enabledAt: Date.now(), problem: null };
    await this.repository.setSettingEntry(roomId, STARTS, input.path, next);
    if (last?.problem) await this.repository.patchSettingEntry(roomId, LAST, input.path, { problem: null });
    return { orgId: room.orgId, view: this.view(next, last && { ...last, problem: null }) };
  }

  /**
   * Every pipeline whose time has come, once, however many API servers there are: each time is claimed in Valkey first. A room that's still busy with the last
   * time is left for the next. How many it started.
   */
  async tick(now = Date.now()): Promise<number> {
    const rooms = (await this.repository.withSetting(STARTS)).filter((room) => room.kind !== "interview");
    return this.lines.each(rooms, (room) => this.runDue(room, now));
  }

  private async runDue(room: Room, now: number): Promise<number> {
    let started = 0;
    const last = entries<Last>(room.settings, LAST);
    for (const stored of Object.values(entries<Stored>(room.settings, STARTS))) {
      const schedule = stored.enabled ? pipelineSchedule(stored.on) : null;
      if (!schedule) continue;
      let slot: number | null;
      try {
        slot = dueRun(schedule, Math.max(stored.enabledAt, last[stored.path]?.slot ?? 0), now);
      } catch {
        continue;
      }
      if (slot === null || (await this.redis.set(`pipelines:slot:${room.id}:${stored.path}:${slot}`, "1", "EX", CLAIM_SECONDS, "NX")) !== "OK") continue;
      if (await this.start(room.id, stored, "schedule", { scheduledAt: new Date(slot).toISOString() }, SCHEDULE, last[stored.path], slot)) started += 1;
    }
    return started;
  }

  /** Something that happened in the room (AutomationTriggersService takes them from the queue): starts what listens for it, and hears how runs ended. */
  async onEvent(room: Room, event: QueuedRoomEvent, by: { id: string | null; name: string }[]): Promise<number> {
    const all = entries<Stored>(room.settings, STARTS);
    const last = entries<Last>(room.settings, LAST);
    if (event.event === "pipeline.finished") {
      const run = event.data as unknown as PipelineEventData;
      const stored = all[run.path];
      if (stored && run.trigger !== "manual") await this.ended(room.id, stored, last[run.path], run);
      return 0;
    }
    let started = 0;
    for (const stored of Object.values(all)) {
      const heard = stored.enabled ? pipelineHears(stored.on, event) : null;
      if (!heard) continue;
      const decision = await this.limiter.hit(`${room.id}:${stored.path}`);
      if (!decision.allowed) {
        await this.note(room.id, stored.path, { problem: "It was set off too often: more than 10 times a minute, so some were passed over." });
        continue;
      }
      const who = by[0];
      if (await this.start(room.id, stored, heard.trigger, { ...heard.data, by }, { id: who?.id ?? "event", name: who?.name ?? "The room" }, last[stored.path])) started += 1;
    }
    return started;
  }

  /** What's noted of its last run: these fields of it, the others as they were. Not of one that has been turned off since. */
  private async note(roomId: string, path: string, more: Partial<Last>): Promise<void> {
    if (await this.repository.patchSettingEntry(roomId, LAST, path, more)) return;
    await this.repository.setSettingEntry(roomId, LAST, path, { at: null, ...more } satisfies Last, { about: STARTS });
  }

  /** What a run said about what starts it, unless someone has turned it off, or on again, meanwhile. */
  private follow(roomId: string, stored: Stored, change: Partial<Stored>): Promise<boolean> {
    return this.repository.patchSettingEntry(roomId, STARTS, stored.path, change, { enabledAt: stored.enabledAt });
  }

  private async start(roomId: string, stored: Stored, trigger: PipelineTrigger, event: Record<string, unknown>, by: { id: string; name: string }, last: Last | undefined, slot?: number): Promise<boolean> {
    const at = slot === undefined ? {} : { slot };
    try {
      const { on } = (await this.runner.pipelines(roomId, { op: "start", path: stored.path, trigger, event }, by)) as { id: string; on: PipelineStarts | null };
      await this.note(roomId, stored.path, { at: Date.now(), problem: null, ...at });
      // The file is anyone's to change, by hand or with git.
      if (!on) await this.follow(roomId, stored, { enabled: false, problem: "Turned off by itself: its file doesn't say what starts it any more." });
      else if (!sameStarts(on, stored.on) && !startsProblem(on)) await this.follow(roomId, stored, { on });
      return true;
    } catch (error) {
      const message = error instanceof HttpException ? error.message : "The room's sandbox couldn't be reached.";
      if (error instanceof ConflictException && STOPS_IT.some((words) => message.includes(words))) await this.follow(roomId, stored, { enabled: false, problem: `Turned off by itself: ${message}` });
      if (!last?.failing) await this.tell(roomId, stored, stored.path, message);
      await this.note(roomId, stored.path, { problem: message, failing: true, ...at });
      this.logger.warn(`A pipeline in ${roomId} didn't start: ${message}`);
      return false;
    }
  }

  /** Whoever turned it on hears when it starts failing, once, and again only after it has worked in between. */
  private async ended(roomId: string, stored: Stored, last: Last | undefined, run: PipelineEventData): Promise<void> {
    if (run.failed && !last?.failing) await this.tell(roomId, stored, run.name, run.message ?? "");
    const failing = run.failed || (run.state === "stopped" && Boolean(last?.failing));
    if (failing !== Boolean(last?.failing)) await this.note(roomId, stored.path, { failing });
  }

  private async tell(roomId: string, stored: Stored, name: string, why: string): Promise<void> {
    if (!stored.by) return;
    // Someone who has left the room, or may not run its code any more, isn't told what's in it.
    const may = await this.rooms.require(roomId, stored.by, "code.run").then(() => true, () => false);
    if (may) await this.notifications.notify({ userIds: [stored.by], type: "pipeline.failed", actorId: null, roomId, payload: { pipeline: name.slice(0, 80), excerpt: why.slice(0, 140) } });
  }
}
