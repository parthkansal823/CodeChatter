/**
 * Automations that start by themselves. A flow turned on has a trigger, kept in its room's settings (`automationTriggers`, one entry each, so two people changing
 * different ones don't undo each other). For a webhook, its address holds a token: only a hash of it is matched against, and the token itself is kept sealed, so
 * people who can run the room's code can see the address again. A flow on a schedule is run by a timer here when its time comes, once, however many API servers
 * there are. Either way the flow runs in the room's sandbox, as Run does, by Activepieces' engine.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

import {
  CHAT_EVENT,
  chatCommandOf,
  dueRun,
  eventNamesOf,
  hasPaths,
  isRoomEvent,
  keptRoomEvent,
  matchesPaths,
  MOST_TRIGGERS,
  nextRun,
  pathsProblem,
  ROOM_EVENTS_QUEUE,
  roomEventOf,
  scheduleOf,
  scheduleProblem,
  startsWithProblem,
  type AutomationRun,
  type AutomationTestEvent,
  type AutomationTrigger,
  type AutomationTriggerInput,
  type AutomationTriggerPatch,
  type PollSettings,
  type QueuedRoomEvent,
  type RoomEventPayload,
  type RoomEventPerson,
  type RoomEventSettings,
  type Schedule,
} from "@codechatter/contracts";
import { BadRequestException, ConflictException, ForbiddenException, HttpException, Inject, Injectable, Logger, NotFoundException, UnauthorizedException, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import type { Redis } from "ioredis";

import { RateLimiter } from "../ai/rate-limit.js";
import { RoomLines } from "../common/room-lines.js";
import type { Env } from "../config/env.js";
import { ENV, VALKEY } from "../infra/tokens.js";
import { RoomsRepository } from "../rooms/rooms.repository.js";
import { SecretBox } from "../vault/secret-box.js";
import { RoomsService } from "../rooms/rooms.service.js";
import { PipelineStartsService } from "../pipelines/pipeline-starts.service.js";
import { RECENT_AUTOMATION_ROOMS, RunnerClient } from "../runner/runner.client.js";
import { TRIGGERS } from "./connections-vault.js";
import { hookAuthProblem, shownAuthOf, storedAuthOf, type StoredHookAuth } from "./hook-auth.js";
import { rightMark, type ResumeRoom } from "./resume-address.js";

/** When each last ran, kept apart from the trigger itself, so a run doesn't undo a change someone's just made. */
const LAST_RUNS = "automationTriggerRuns";
/** Runs waiting for a time (a Delay), by run: kept with the room, so they're carried on when it comes even if the sandbox has stopped meanwhile. */
const WAITS = "automationWaits";
/** How long after a room's last automation its waiting runs are looked for. */
const RECENT_MS = 30 * 60_000;
const WEBHOOK_USER = { id: "webhook", name: "Webhook" };
const SCHEDULE_USER = { id: "schedule", name: "Schedule" };
const EVENT_USER = { id: "event", name: "Room event" };
const POLL_USER = { id: "poll", name: "New items" };
/** How often the queue of room events is looked at: a flow on one starts within about this long of collab sending it. */
const EVENTS_TICK_MS = 1000;
/** How many rooms' sandboxes are asked at once, for each kind of work: each can take a minute to answer. */
const ROOMS_AT_ONCE = 25;
/** Events waiting for one room, and for all of them. A room's flows run at most 30 times a minute, so past this someone is setting them off again and again. */
const MOST_WAITING = 200;
const MOST_WAITING_IN_ALL = 5000;
/** Addresses of waiting runs without the room's mark, from before there was one, may still wake a stopped sandbox this many times a day. */
const OLD_ADDRESSES_A_DAY = 5;
/** How long a webhook told to answer when the flow finishes waits for it. */
const MOST_WAIT_MS = 30_000;
const TEST_EVENT_SECONDS = 600;
/** A time on a schedule is claimed for a day: long enough that no other server runs it too. */
const CLAIM_SECONDS = 24 * 60 * 60;
/** What the sandbox says when a flow on a schedule can't run again until someone changes it, so it's turned off rather than tried every time. */
const STOPS_IT = ["isn't in the room any more", "doesn't start on a schedule any more", "doesn't start on a room event any more", "listens for another room event now", "doesn't start on a service's new items any more"];

type Stored = {
  id: string;
  kind: AutomationTrigger["kind"];
  flowId: string;
  path: string;
  enabled: boolean;
  respond: AutomationTrigger["respond"];
  /** A webhook's. */
  tokenHash?: string;
  tokenSealed?: string;
  /** What a call must show besides the address (hook-auth.ts). */
  auth?: StoredHookAuth;
  /** A schedule's: when it runs, and when it was last turned on, as nothing from before that is run. */
  schedule?: Schedule;
  /** A room event's: what it listens for. */
  event?: RoomEventSettings;
  /** A polling trigger's: how often it looks, and when it last did. */
  poll?: PollSettings;
  polledAt?: number;
  enabledAt?: number;
  problem?: string | null;
  createdBy: string | null;
  createdAt: number;
};
/** `slot` is the time on the schedule a run was for; `problem`, why the last time didn't run. */
type LastRun = { at: number; id: string | null; slot?: number; problem?: string | null };
type SettingRoom = { id: string; kind: string; settings: unknown };
/** `raw` is the body as it came, which a signature is checked against. */
export type HookCall = { method: string; body: unknown; headers: Record<string, string>; query: Record<string, string>; raw: Buffer };
export type Change = { orgId: string; trigger: AutomationTrigger };

const hashOf = (token: string) => createHash("sha256").update(token).digest("hex");
const sameHash = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const sameSchedule = (a: Schedule | undefined, b: Schedule | undefined) => a?.cron === b?.cron && a?.timezone === b?.timezone;

@Injectable()
export class AutomationTriggersService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger("Automations");
  private readonly limiter: RateLimiter;
  private readonly eventLimiter: RateLimiter;
  private timer: ReturnType<typeof setInterval> | null = null;
  private events: ReturnType<typeof setInterval> | null = null;
  private readonly oldAddresses: RateLimiter;
  private readonly schedules = new RoomLines(ROOMS_AT_ONCE);
  private readonly polls = new RoomLines(ROOMS_AT_ONCE);
  private readonly waits = new RoomLines(ROOMS_AT_ONCE);
  private readonly heard = new RoomLines(ROOMS_AT_ONCE);
  private waitingInAll = 0;
  private draining = false;

  constructor(
    private readonly rooms: RoomsService,
    private readonly repository: RoomsRepository,
    private readonly runner: RunnerClient,
    @Inject(ENV) private readonly env: Env,
    @Inject(VALKEY) private readonly redis: Redis,
    private readonly secrets: SecretBox,
    private readonly pipelines: PipelineStartsService,
  ) {
    // Each address, 60 calls a minute: enough for a busy repository, not enough to keep a room's sandbox busy for someone else.
    this.limiter = new RateLimiter(redis, { limit: 60, windowSeconds: 60, prefix: "automations:hook" });
    // A flow on a room event, 30 runs a minute: files are only sent once people stop typing, so more is a flow setting something off again and again.
    this.eventLimiter = new RateLimiter(redis, { limit: 30, windowSeconds: 60, prefix: "automations:event" });
    this.oldAddresses = new RateLimiter(redis, { limit: OLD_ADDRESSES_A_DAY, windowSeconds: 24 * 60 * 60, prefix: "automations:old-address" });
  }

  onModuleInit(): void {
    this.timer = setInterval(() => void this.tick().catch((error: unknown) => this.logger.warn(`schedules: ${String(error)}`)), this.env.AUTOMATION_SCHEDULE_TICK_MS);
    this.timer.unref();
    this.events = setInterval(() => void this.drain().catch((error: unknown) => this.logger.warn(`room events: ${String(error)}`)), EVENTS_TICK_MS);
    this.events.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.events) clearInterval(this.events);
  }

  /** Turning flows on and off needs Run rights, as running one does; an interview isn't the place for it. */
  private async manage(roomId: string, userId: string) {
    const found = await this.rooms.require(roomId, userId, "code.run");
    if (found.room.kind === "interview") throw new ForbiddenException("This isn't available in an interview.");
    return found;
  }

  private seal(roomId: string, secret: string): string {
    return this.secrets.seal("trigger", roomId, secret) as unknown as string;
  }

  private entries<T>(settings: unknown, key: string): Record<string, T> {
    const value = (settings as Record<string, unknown> | null)?.[key];
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, T>) : {};
  }

  /** Nothing from before it was turned on, or from before the last time it ran. */
  private sinceOf(trigger: Stored, last: LastRun | undefined) {
    return Math.max(trigger.enabledAt ?? trigger.createdAt, last?.slot ?? 0);
  }

  private shown(roomId: string, trigger: Stored, last: LastRun | undefined): AutomationTrigger {
    const token = trigger.tokenSealed ? this.secrets.open("trigger", roomId, trigger.tokenSealed) : null;
    const url = token ? `${this.env.APP_URL.replace(/\/$/, "")}/api/hooks/automations/${roomId}/${token}` : null;
    let nextRunAt: number | null = null;
    if (trigger.kind === "poll" && trigger.enabled && trigger.poll) nextRunAt = Math.max(Date.now(), (trigger.polledAt ?? trigger.enabledAt ?? trigger.createdAt) + trigger.poll.everyMinutes * 60_000);
    if (trigger.kind === "schedule" && trigger.enabled && trigger.schedule) {
      try {
        nextRunAt = nextRun(trigger.schedule.cron, trigger.schedule.timezone, Math.max(Date.now(), this.sinceOf(trigger, last)));
      } catch {
        nextRunAt = null;
      }
    }
    return {
      id: trigger.id,
      kind: trigger.kind,
      flowId: trigger.flowId,
      path: trigger.path,
      enabled: trigger.enabled,
      respond: trigger.respond,
      url,
      testUrl: url ? `${url}/test` : null,
      schedule: trigger.schedule ?? null,
      nextRunAt,
      event: trigger.event ?? null,
      poll: trigger.kind === "poll" ? (trigger.poll ?? null) : null,
      auth: trigger.kind === "webhook" ? shownAuthOf(trigger.auth) : null,
      problem: trigger.problem ?? last?.problem ?? null,
      createdBy: trigger.createdBy,
      createdAt: trigger.createdAt,
      lastRunAt: last?.id ? last.at : null,
      lastRunId: last?.id ?? null,
    };
  }

  private async one(roomId: string, userId: string, id: string) {
    const { room } = await this.manage(roomId, userId);
    const trigger = this.entries<Stored>(room.settings, TRIGGERS)[id];
    if (!trigger) throw new NotFoundException("That automation isn't turned on any more.");
    return { room, trigger, last: this.entries<LastRun>(room.settings, LAST_RUNS)[id] };
  }

  async list(roomId: string, userId: string): Promise<AutomationTrigger[]> {
    const { room } = await this.manage(roomId, userId);
    const last = this.entries<LastRun>(room.settings, LAST_RUNS);
    return Object.values(this.entries<Stored>(room.settings, TRIGGERS))
      .sort((a, b) => a.createdAt - b.createdAt)
      .map((trigger) => this.shown(roomId, trigger, last[trigger.id]));
  }

  async create(roomId: string, userId: string, input: AutomationTriggerInput): Promise<Change> {
    const { room } = await this.manage(roomId, userId);
    const existing = Object.values(this.entries<Stored>(room.settings, TRIGGERS));
    if (existing.some((trigger) => trigger.flowId === input.flowId && trigger.kind === input.kind)) throw new ConflictException("This flow is already turned on.");
    if (existing.length >= MOST_TRIGGERS) throw new ConflictException(`A room can have ${MOST_TRIGGERS} automations turned on. Turn one off first.`);
    const now = Date.now();
    const base = { id: `trg_${randomBytes(8).toString("hex")}`, kind: input.kind, flowId: input.flowId, path: input.path, enabled: true, respond: input.respond, createdBy: userId, createdAt: now };
    let trigger: Stored;
    if (input.kind === "schedule") trigger = { ...base, schedule: input.schedule!, enabledAt: now };
    else if (input.kind === "event") trigger = { ...base, event: input.event! };
    else if (input.kind === "poll") {
      // The piece remembers what's there now, so only what's new from here on runs; a flow that doesn't start on new items is refused, saying why.
      await this.pollHook(roomId, { path: input.path, flowId: input.flowId }, "ON_ENABLE", userId);
      trigger = { ...base, poll: input.poll!, enabledAt: now, polledAt: now };
    }
    else {
      const token = randomBytes(24).toString("base64url");
      trigger = { ...base, tokenHash: hashOf(token), tokenSealed: this.seal(roomId, token) };
    }
    // Someone else, or a second click, may have turned it on since the look above: two would run it twice each time.
    const added = await this.repository.addSettingEntry(roomId, TRIGGERS, trigger.id, trigger, { most: MOST_TRIGGERS, unlike: { flowId: input.flowId, kind: input.kind } });
    if (!added) throw new ConflictException("This flow was just turned on by someone else, or the room has no space for more.");
    return { orgId: room.orgId, trigger: this.shown(roomId, trigger, undefined) };
  }

  async update(roomId: string, userId: string, id: string, patch: AutomationTriggerPatch): Promise<Change> {
    const { room, trigger, last } = await this.one(roomId, userId, id);
    if (patch.schedule && trigger.kind !== "schedule") throw new BadRequestException("Only a flow on a schedule has a time to run.");
    if (patch.event && trigger.kind !== "event") throw new BadRequestException("Only a flow on a room event listens for one.");
    if (patch.auth && trigger.kind !== "webhook") throw new BadRequestException("Only a webhook is called from outside.");
    if (patch.poll && trigger.kind !== "poll") throw new BadRequestException("Only a flow on a service's new items looks for them.");
    const turningOn = patch.enabled === true && !trigger.enabled;
    // A polling trigger turned on again starts from what's there then; turned off, the piece forgets.
    if (trigger.kind === "poll" && turningOn) await this.pollHook(roomId, trigger, "ON_ENABLE", userId);
    if (trigger.kind === "poll" && patch.enabled === false && trigger.enabled) await this.pollHook(roomId, trigger, "ON_DISABLE", userId).catch(() => {});
    const changes: Partial<Stored> = {
      ...(patch.enabled !== undefined && { enabled: patch.enabled }),
      ...(patch.respond && { respond: patch.respond }),
      ...(patch.path && { path: patch.path }),
      ...(patch.schedule && { schedule: patch.schedule }),
      ...(patch.event && { event: patch.event }),
      ...(patch.poll && { poll: patch.poll }),
      ...(patch.auth && { auth: storedAuthOf(patch.auth, (secret) => this.seal(roomId, secret)) }),
      // Turned on again: nothing it missed while it was off is run, and why it stopped is forgotten.
      ...(turningOn && { enabledAt: Date.now(), problem: null, ...(trigger.kind === "poll" && { polledAt: Date.now() }) }),
    };
    if (!(await this.repository.patchSettingEntry(roomId, TRIGGERS, id, changes))) throw new NotFoundException("That automation isn't turned on any more.");
    if (turningOn && last?.problem) await this.repository.patchSettingEntry(roomId, LAST_RUNS, id, { problem: null });
    return { orgId: room.orgId, trigger: this.shown(roomId, { ...trigger, ...changes }, turningOn && last ? { ...last, problem: null } : last) };
  }

  /** A new address: the old one stops working at once. */
  async rotate(roomId: string, userId: string, id: string): Promise<Change> {
    const { room, trigger, last } = await this.one(roomId, userId, id);
    if (trigger.kind !== "webhook") throw new BadRequestException("Only a webhook has an address.");
    const token = randomBytes(24).toString("base64url");
    const address = { tokenHash: hashOf(token), tokenSealed: this.seal(roomId, token) };
    if (!(await this.repository.patchSettingEntry(roomId, TRIGGERS, id, address))) throw new NotFoundException("That automation isn't turned on any more.");
    return { orgId: room.orgId, trigger: this.shown(roomId, { ...trigger, ...address }, last) };
  }

  async remove(roomId: string, userId: string, id: string): Promise<Change> {
    const { room, trigger, last } = await this.one(roomId, userId, id);
    if (trigger.kind === "poll" && trigger.enabled) await this.pollHook(roomId, trigger, "ON_DISABLE", userId).catch(() => {});
    await this.repository.setSettingEntry(roomId, TRIGGERS, id, null);
    await this.repository.setSettingEntry(roomId, LAST_RUNS, id, null);
    return { orgId: room.orgId, trigger: this.shown(roomId, trigger, last) };
  }

  /** What's noted of its last run: these fields of it, the others as they were. Not of one that has been removed since. */
  private async note(roomId: string, id: string, more: Partial<LastRun>): Promise<void> {
    if (await this.repository.patchSettingEntry(roomId, LAST_RUNS, id, more)) return;
    await this.repository.setSettingEntry(roomId, LAST_RUNS, id, { at: Date.now(), id: null, ...more } satisfies LastRun, { about: TRIGGERS });
  }

  /** Turned off by itself, unless someone has changed it meanwhile. */
  private async turnOff(roomId: string, trigger: Stored, why: string): Promise<void> {
    await this.repository.patchSettingEntry(roomId, TRIGGERS, trigger.id, { enabled: false, problem: `Turned off by itself: ${why}` }, { path: trigger.path, enabledAt: trigger.enabledAt });
  }

  /** A polling trigger's hook, in the room's sandbox (automation.py's poll), with the room's connections. */
  private async pollHook(roomId: string, flow: { path: string; flowId?: string }, hook: "ON_ENABLE" | "RUN" | "ON_DISABLE" | "TEST", user: string | { id: string; name: string }) {
    const who = typeof user === "string" ? { id: user, name: "Someone" } : user;
    try {
      return (await this.runner.automations(roomId, { op: "poll", path: flow.path, flowId: flow.flowId, hook }, who)) as { schedule?: unknown; items?: unknown; runs?: string[]; passedOver?: number };
    } catch (error) {
      if (error instanceof ConflictException) throw new BadRequestException(error.message);
      throw error;
    }
  }

  /** An example of what a polling trigger gives, asked of the service now: for setting the flow up with real data. */
  async pollTest(roomId: string, user: { id: string; name: string }, flow: { path: string; flowId?: string }): Promise<{ items: unknown[] }> {
    await this.manage(roomId, user.id);
    const answer = await this.pollHook(roomId, flow, "TEST", user);
    return { items: Array.isArray(answer.items) ? answer.items : [] };
  }

  /** What the test address was last sent, for setting the flow up with real data. */
  async testEvent(roomId: string, userId: string, id: string): Promise<AutomationTestEvent | null> {
    await this.one(roomId, userId, id);
    const raw = await this.redis.get(`automations:test:${roomId}:${id}`);
    return raw ? (JSON.parse(raw) as AutomationTestEvent) : null;
  }

  /** A call to a webhook's address. Nothing about the room or its flows is told to someone without the right address. */
  async hook(roomId: string, token: string, call: HookCall, test: boolean): Promise<{ status: number; body: unknown }> {
    const room = await this.repository.findById(roomId);
    const hash = hashOf(token);
    const trigger = room && room.kind !== "interview" ? Object.values(this.entries<Stored>(room.settings, TRIGGERS)).find((each) => each.kind === "webhook" && each.tokenHash && sameHash(each.tokenHash, hash)) : undefined;
    if (!trigger) throw new NotFoundException("There's no automation at this address.");
    const decision = await this.limiter.hit(trigger.id);
    if (!decision.allowed) throw new HttpException(`Too many calls to this automation. Try again in ${decision.retryAfterSeconds ?? 60} seconds.`, 429);
    // What it must show besides the address: the test address says whether it did, the live one refuses it if not.
    const sealed = trigger.auth && trigger.auth.kind !== "none" ? trigger.auth.secretSealed : null;
    const problem = hookAuthProblem(trigger.auth, sealed ? this.secrets.open("trigger", roomId, sealed) : null, call);
    if (test) {
      const { raw: _raw, ...shown } = call;
      const event: AutomationTestEvent = { ...shown, at: Date.now(), authorized: problem === null, why: problem };
      await this.redis.set(`automations:test:${roomId}:${trigger.id}`, JSON.stringify(event), "EX", TEST_EVENT_SECONDS);
      return { status: 200, body: { ok: true, test: true, authorized: problem === null } };
    }
    if (!trigger.enabled) throw new ConflictException("This automation is turned off.");
    if (problem) throw new UnauthorizedException(`This call didn't show what this automation asks for: ${problem}`);
    const started = (await this.runner.automations(roomId, { op: "run", path: trigger.path, flowId: trigger.flowId, payload: call.body ?? {}, headers: call.headers, query: call.query, trigger: "webhook" }, WEBHOOK_USER)) as { id: string };
    await this.note(roomId, trigger.id, { at: Date.now(), id: started.id, problem: null });
    if (trigger.respond === "now") return { status: 202, body: { id: started.id } };
    // Answering when the flow finishes: what its last step gave, or why it failed.
    for (const until = Date.now() + MOST_WAIT_MS; Date.now() < until; ) {
      await sleep(400);
      let run: AutomationRun;
      try {
        run = (await this.runner.automations(roomId, { op: "run-details", id: started.id }, WEBHOOK_USER)) as AutomationRun;
      } catch (error) {
        if (error instanceof ConflictException) continue;
        throw error;
      }
      if (run.status === "PAUSED") {
        const answer = (run as { waitpoint?: { responseToSend?: { status?: number; body?: unknown } } | null }).waitpoint?.responseToSend;
        return answer ? { status: typeof answer.status === "number" ? answer.status : 200, body: answer.body ?? null } : { status: 202, body: { id: run.id, status: "waiting" } };
      }
      if (run.status !== "SUCCEEDED") return { status: 500, body: { id: run.id, status: run.status, error: run.failedStep?.message ?? run.message ?? "The flow didn't finish." } };
      const steps = Object.values(run.steps ?? {});
      return { status: 200, body: steps.at(-1)?.output ?? null };
    }
    return { status: 202, body: { id: started.id, status: "running" } };
  }

  /**
   * The timer: every flow on a schedule whose time has come is run, once. Each time is claimed in Valkey first, so with several API servers only one runs it,
   * and a restart doesn't run it again (when it ran is also kept with the room). A room that's still busy with the last time is left for the next. Returns how
   * many it started.
   */
  async tick(now = Date.now()): Promise<number> {
    const rooms = (await this.repository.withSetting(TRIGGERS)).filter((room) => room.kind !== "interview");
    const started = await Promise.all([
      this.schedules.each(rooms, (room) => this.runDue(room, now)),
      this.pipelines.tick(now),
      this.polls.each(rooms, (room) => this.pollDue(room, now)),
      this.carryOnWaits(now),
    ]);
    return started.reduce((sum, count) => sum + count, 0);
  }

  private async runDue(room: SettingRoom, now: number): Promise<number> {
    let started = 0;
    const last = this.entries<LastRun>(room.settings, LAST_RUNS);
    for (const trigger of Object.values(this.entries<Stored>(room.settings, TRIGGERS))) {
      if (trigger.kind !== "schedule" || !trigger.enabled || !trigger.schedule) continue;
      let slot: number | null;
      try {
        slot = dueRun(trigger.schedule, this.sinceOf(trigger, last[trigger.id]), now);
      } catch {
        continue;
      }
      if (slot === null) continue;
      const claimed = await this.redis.set(`automations:slot:${room.id}:${trigger.id}:${slot}`, "1", "EX", CLAIM_SECONDS, "NX");
      if (claimed !== "OK") continue;
      if (await this.runScheduled(room.id, trigger, slot)) started += 1;
    }
    return started;
  }

  /**
   * Polling triggers whose time to look has come: each asks its service what's new (the piece remembers what it has seen), and each new item is a run of
   * its own. Each look is claimed in Valkey first, so with several API servers only one looks. A flow that no longer starts on new items turns itself off.
   */
  private async pollDue(room: SettingRoom, now: number): Promise<number> {
    let started = 0;
    for (const trigger of Object.values(this.entries<Stored>(room.settings, TRIGGERS))) {
      if (trigger.kind !== "poll" || !trigger.enabled || !trigger.poll) continue;
      const since = trigger.polledAt ?? trigger.enabledAt ?? trigger.createdAt;
      if (now < since + trigger.poll.everyMinutes * 60_000) continue;
      const claimed = await this.redis.set(`automations:poll:${room.id}:${trigger.id}:${since}`, "1", "EX", CLAIM_SECONDS, "NX");
      if (claimed !== "OK") continue;
      if (!(await this.repository.patchSettingEntry(room.id, TRIGGERS, trigger.id, { polledAt: now }, { enabled: true }))) continue;
      try {
        const answer = await this.pollHook(room.id, trigger, "RUN", POLL_USER);
        const runs = Array.isArray(answer.runs) ? answer.runs : [];
        started += runs.length;
        const passed = typeof answer.passedOver === "number" && answer.passedOver > 0 ? `${answer.passedOver} new items were passed over: the room already had 20 runs waiting.` : null;
        if (runs.length || passed) await this.note(room.id, trigger.id, { at: now, ...(runs.length && { id: runs.at(-1)! }), problem: passed });
        // It worked, so what went wrong the last time is over.
        else await this.repository.patchSettingEntry(room.id, LAST_RUNS, trigger.id, { problem: null });
      } catch (error) {
        const message = error instanceof HttpException ? error.message : "The room's sandbox couldn't be reached.";
        if (STOPS_IT.some((words) => message.includes(words))) await this.turnOff(room.id, trigger, message);
        else await this.note(room.id, trigger.id, { problem: message });
        this.logger.warn(`A flow on new items in ${room.id} didn't look: ${message}`);
      }
    }
    return started;
  }

  /**
   * Runs waiting for a time: learnt from rooms that ran automations lately (the sandbox says, without waking), kept with the room, and carried on when it
   * comes, waking the room's sandbox if it has stopped. Each is claimed first, so with several API servers one carries it on.
   */
  private async carryOnWaits(now: number): Promise<number> {
    await this.redis.zremrangebyscore(RECENT_AUTOMATION_ROOMS, "-inf", now - RECENT_MS);
    const recent = new Set(await this.redis.zrangebyscore(RECENT_AUTOMATION_ROOMS, now - RECENT_MS, "+inf"));
    const waiting = await this.repository.withSetting(WAITS);
    const rooms = [...new Set([...recent, ...waiting.map((room) => room.id)])].map((id) => ({ id }));
    return this.waits.each(rooms, ({ id }) => this.carryOnRoom(id, recent.has(id), now));
  }

  private async carryOnRoom(roomId: string, recent: boolean, now: number): Promise<number> {
    const room = await this.repository.findById(roomId);
    if (!room || room.kind === "interview") return 0;
    const known = { ...this.entries<{ at: number }>(room.settings, WAITS) };
    if (recent) {
      try {
        const { waits = [] } = (await this.runner.automations(roomId, { op: "waits" }, SCHEDULE_USER)) as { waits?: Array<{ id: string; path: string; type: string; resumeAt: number | null }> };
        for (const wait of waits) {
          if (wait.type !== "DELAY" || typeof wait.resumeAt !== "number" || known[wait.id]?.at === wait.resumeAt) continue;
          known[wait.id] = { at: wait.resumeAt };
          await this.repository.setSettingEntry(roomId, WAITS, wait.id, { at: wait.resumeAt, path: wait.path });
        }
      } catch (error) {
        this.logger.warn(`The waiting runs in ${roomId} couldn't be looked at: ${String(error)}`);
      }
    }
    let resumed = 0;
    for (const [runId, wait] of Object.entries(known)) {
      if (typeof wait?.at !== "number" || wait.at > now) continue;
      if ((await this.redis.set(`automations:wait:${roomId}:${runId}`, "1", "EX", 60, "NX")) !== "OK") continue;
      try {
        await this.runner.automations(roomId, { op: "resume", id: runId }, SCHEDULE_USER);
        resumed += 1;
      } catch (error) {
        // Carried on already (by a person, early), or no longer kept: there's nothing left to wait for. Anything else is tried again.
        if (!(error instanceof ConflictException)) continue;
      }
      await this.repository.setSettingEntry(roomId, WAITS, runId, null);
    }
    return resumed;
  }

  /**
   * A call to a waiting run's address (the webhook piece's "respond and wait for the next call", an approval's link): it carries on with what was sent. The
   * token in the address is the run's own, checked in the sandbox. With /sync, the caller waits for the run, as a webhook told to answer when it finishes.
   */
  async resumeHook(address: ResumeRoom, runId: string, token: string, call: HookCall, sync: boolean): Promise<{ status: number; body: unknown }> {
    const roomId = address.room;
    const marked = rightMark(this.env.SERVICE_SECRET, address);
    const room = address.mark && !marked ? null : await this.repository.findById(roomId);
    if (!room || room.kind === "interview") throw new NotFoundException("Nothing is waiting at this address.");
    // Without the mark, anyone could have made it up, so all of them count together.
    const decision = await this.limiter.hit(marked ? `resume:${roomId}:${runId}` : `resume:${roomId}`);
    if (!decision.allowed) throw new HttpException(`Too many calls. Try again in ${decision.retryAfterSeconds ?? 60} seconds.`, 429);
    if (!marked && !(await this.isWaiting(roomId, runId)) && !(await this.oldAddresses.hit(roomId)).allowed) throw new NotFoundException("Nothing is waiting at this address.");
    const asked = Date.now();
    try {
      await this.runner.automations(roomId, { op: "resume", id: runId, token, payload: { body: call.body ?? {}, headers: call.headers, queryParams: call.query } }, WEBHOOK_USER);
    } catch (error) {
      if (error instanceof ConflictException) throw new NotFoundException("Nothing is waiting at this address.");
      throw error;
    }
    if (!sync) return { status: 200, body: { id: runId, resumed: true } };
    return this.answerWhenDone(roomId, runId, asked);
  }

  /** Whether the room's sandbox, if it's running, knows of this run waiting. Asking doesn't wake it. */
  private async isWaiting(roomId: string, runId: string): Promise<boolean> {
    const { waits = [] } = (await this.runner.automations(roomId, { op: "waits" }, WEBHOOK_USER).catch(() => ({}))) as { waits?: Array<{ id: string }> };
    return waits.some((wait) => wait.id === runId);
  }

  /** What a caller waiting for a run is told: its last step's output; what a step that waits again said to answer; or why it failed. */
  private async answerWhenDone(roomId: string, runId: string, since: number): Promise<{ status: number; body: unknown }> {
    for (const until = Date.now() + MOST_WAIT_MS; Date.now() < until; ) {
      await sleep(400);
      let run: AutomationRun & { waitpoint?: { responseToSend?: { status?: number; body?: unknown } } | null };
      try {
        run = (await this.runner.automations(roomId, { op: "run-details", id: runId }, WEBHOOK_USER)) as typeof run;
      } catch (error) {
        if (error instanceof ConflictException) continue;
        throw error;
      }
      // The same run carries on: what counts is it finishing after the call.
      if (!run.finishedAt || run.finishedAt < since) continue;
      if (run.status === "PAUSED") {
        const answer = run.waitpoint?.responseToSend;
        return answer ? { status: typeof answer.status === "number" ? answer.status : 200, body: answer.body ?? null } : { status: 202, body: { id: run.id, status: "waiting" } };
      }
      if (run.status !== "SUCCEEDED") return { status: 500, body: { id: run.id, status: run.status, error: run.failedStep?.message ?? run.message ?? "The flow didn't finish." } };
      return { status: 200, body: Object.values(run.steps ?? {}).at(-1)?.output ?? null };
    }
    return { status: 202, body: { id: runId, status: "running" } };
  }

  private async runScheduled(roomId: string, trigger: Stored, slot: number): Promise<boolean> {
    const schedule = trigger.schedule!;
    // What Activepieces' schedule piece gives the flow, and the time it was for.
    const payload = { cron_expression: schedule.cron, timezone: schedule.timezone, scheduled_at: new Date(slot).toISOString() };
    return this.runTriggered(roomId, trigger, payload, slot);
  }

  /**
   * Room events: what collab saw people change in the files, and what the audit log heard (AuditService), queued in Valkey. Taking from the list is atomic,
   * so with several API servers each event is run once. A room's are run in order.
   */
  async drain(): Promise<void> {
    if (this.draining) return;
    this.draining = true;
    try {
      while (this.waitingInAll < MOST_WAITING_IN_ALL) {
        const batch = await this.redis.lpop(ROOM_EVENTS_QUEUE, 50);
        if (!batch?.length) break;
        for (const raw of batch) this.hear(raw);
      }
    } finally {
      this.draining = false;
    }
  }

  private hear(raw: string): void {
    let event: QueuedRoomEvent;
    try {
      event = JSON.parse(raw) as QueuedRoomEvent;
    } catch {
      return;
    }
    if (!event || typeof event.room !== "string" || !/^[A-Z0-9]{6}$/.test(event.room) || !isRoomEvent(event.event)) return;
    if (this.heard.waiting(event.room) >= MOST_WAITING) return this.logger.warn(`Events in ${event.room} are passed over: too many are waiting.`);
    this.waitingInAll += 1;
    void this.heard
      .run(event.room, () => this.onEvent(event))
      .catch((error: unknown) => this.logger.warn(`A room event wasn't handled: ${String(error)}`))
      .finally(() => (this.waitingInAll -= 1));
  }

  private async onEvent(event: QueuedRoomEvent): Promise<void> {
    const room = await this.repository.findById(event.room);
    if (!room || room.kind === "interview") return;
    // A Run or tests that failed are listened for as finished, and as failed.
    const heard = eventNamesOf(event);
    const listening = Object.values(this.entries<Stored>(room.settings, TRIGGERS)).filter((trigger) => trigger.kind === "event" && trigger.enabled && trigger.event && heard.includes(trigger.event.event));
    if (listening.length === 0 && !this.pipelines.has(room.settings)) return;
    // The audit log knows who by their id; collab already says their name.
    const people = Array.isArray(event.by) ? (event.by as Array<string | RoomEventPerson>) : [];
    const ids = people.filter((each): each is string => typeof each === "string");
    const names = ids.length ? await this.repository.userNames(ids) : new Map<string, string>();
    const by: RoomEventPerson[] = people.map((each) => (typeof each === "string" ? { id: each, name: names.get(each) ?? "Someone" } : { id: each.id ?? null, name: String(each.name ?? "Someone") }));
    await this.pipelines.onEvent(room, event, by).catch((error: unknown) => this.logger.warn(`A room event wasn't handled for pipelines: ${String(error)}`));
    for (const trigger of listening) {
      const listens = trigger.event!;
      let files = event.files;
      let data = event.data;
      if (event.event === "files.changed") {
        // A folder renamed, moved or deleted takes its files with it; one just made doesn't change any.
        files = (event.files ?? []).filter((file) => matchesPaths(file.path, listens.paths, file.kind === "folder" && (file.change === "renamed" || file.change === "moved" || file.change === "deleted") ? "folder" : "file"));
        if (files.length === 0) continue;
      } else if (hasPaths(listens.event)) {
        // A Run or tests: of the file asked for.
        if (!matchesPaths(String(event.data?.path ?? ""), listens.paths)) continue;
      } else if (listens.event === CHAT_EVENT) {
        // A message that starts as asked, with what follows it: a command's arguments.
        const command = chatCommandOf(String(event.data?.text ?? ""), listens.startsWith);
        if (!command) continue;
        data = { ...event.data, args: command.args };
      }
      const decision = await this.eventLimiter.hit(trigger.id);
      if (!decision.allowed) {
        await this.note(room.id, trigger.id, { problem: "It was set off too often: more than 30 times a minute, so some were passed over." });
        continue;
      }
      const payload: RoomEventPayload = {
        event: listens.event,
        at: new Date(event.at || Date.now()).toISOString(),
        by,
        ...(files && { files }),
        ...(event.event === "files.changed" && event.more ? { more: event.more } : {}),
        ...(data && { data }),
      };
      await this.runTriggered(room.id, trigger, payload);
    }
  }

  /** Runs a flow its schedule or a room event started, and keeps the trigger in step with the flow's file. */
  private async runTriggered(roomId: string, trigger: Stored, payload: unknown, slot?: number): Promise<boolean> {
    const kind = trigger.kind === "schedule" ? "schedule" : "event";
    try {
      const answer = (await this.runner.automations(roomId, { op: "run", path: trigger.path, flowId: trigger.flowId, payload, trigger: kind }, kind === "schedule" ? SCHEDULE_USER : EVENT_USER)) as { id: string; trigger?: { triggerName?: string; input?: Record<string, unknown>; room?: unknown } };
      await this.note(roomId, trigger.id, { at: Date.now(), id: answer.id, problem: null, ...(slot !== undefined && { slot }) });
      // The flow is a file anyone can change, by hand or with git: when what starts it has changed, the next time goes by that.
      if (kind === "schedule") {
        const now = answer.trigger?.triggerName ? scheduleOf(answer.trigger.triggerName, answer.trigger.input ?? {}) : null;
        if (now && !sameSchedule(now, trigger.schedule) && !scheduleProblem(now)) await this.repository.patchSettingEntry(roomId, TRIGGERS, trigger.id, { schedule: now }, { path: trigger.path, schedule: trigger.schedule });
      } else {
        const found = roomEventOf({ room: answer.trigger?.room });
        // Kept trimmed, as the API keeps what it's sent.
        const now = found ? keptRoomEvent(found) : null;
        if (now && JSON.stringify(now) !== JSON.stringify(trigger.event) && !pathsProblem(now.paths) && !startsWithProblem(now.startsWith)) await this.repository.patchSettingEntry(roomId, TRIGGERS, trigger.id, { event: now }, { path: trigger.path, event: trigger.event });
      }
      return true;
    } catch (error) {
      const message = error instanceof HttpException ? error.message : "The room's sandbox couldn't be reached.";
      if (error instanceof ConflictException && STOPS_IT.some((words) => message.includes(words))) await this.turnOff(roomId, trigger, message);
      // The last run that did start is still shown; this time is passed over, with why.
      await this.note(roomId, trigger.id, { ...(slot !== undefined && { slot }), problem: message });
      this.logger.warn(`A flow started by ${kind === "schedule" ? "its schedule" : "a room event"} in ${roomId} didn't run: ${message}`);
      return false;
    }
  }
}
