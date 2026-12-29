/**
 * People's statuses (contracts: person-status.ts): what each chose, and their schedule for Do
 * not disturb (contracts: quiet-hours.ts), in Postgres; and whether they've stopped using every
 * tab they have open, in Valkey, as it only matters while they do.
 *
 * Who sees one: the people they share a room with, on their own channels, wherever they are.
 * Someone only watching a public room isn't one of them, and neither is a candidate in an
 * interview, whose interviewers' words aren't for them.
 */
import { inQuietHours, isPlain, quietSpan, statusNow, type KeptQuietHours, type PersonStatus, type QuietHours, type StatusEvent, type StatusInput, type StatusList } from "@codechatter/contracts";
import { schema, type DbHandle } from "@codechatter/db";
import { Inject, Injectable, Logger, type OnModuleDestroy } from "@nestjs/common";
import { and, eq, inArray, isNotNull, ne } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { Redis } from "ioredis";
import type { z } from "zod";

import { DB, VALKEY } from "../infra/tokens.js";

const idleKey = (userId: string) => `status:idle:${userId}`;
/** Longer than anyone leaves a tab unused; only so a server that stopped without a word leaves nothing behind. */
const IDLE_SECONDS = 24 * 3600;
/** A reload closes one connection and opens another, and tabs come and go together: look once they've settled. */
const SETTLE_MS = 1500;

/** Whether each of a person's open connections says it isn't being used, on every server. */
type OpenTabs = (userId: string) => Promise<boolean[]>;

@Injectable()
export class StatusService implements OnModuleDestroy {
  private readonly logger = new Logger(StatusService.name);
  private readonly settling = new Map<string, NodeJS.Timeout>();
  private push: ((userIds: string[], event: StatusEvent) => void) | null = null;
  private openTabs: OpenTabs = async () => [];

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(VALKEY) private readonly valkey: Redis,
  ) {}

  onModuleDestroy() {
    for (const timer of this.settling.values()) clearTimeout(timer);
    this.settling.clear();
  }

  /** The events gateway's way to reach people live, and to see which tabs they have open. */
  setLive(push: (userIds: string[], event: StatusEvent) => void, openTabs: OpenTabs) {
    this.push = push;
    this.openTabs = openTabs;
  }

  /** You, and everyone you share a room with who has a status now, or quiet times ahead. */
  async list(userId: string): Promise<StatusList> {
    const people = [userId, ...(await this.seenBy(userId))];
    const { userSettings, userStatus } = schema;
    const [rows, schedules, idle] = await Promise.all([
      this.handle.db.select().from(userStatus).where(inArray(userStatus.userId, people)),
      this.handle.db.select({ userId: userSettings.userId, hours: userSettings.quietHours }).from(userSettings).where(and(inArray(userSettings.userId, people), isNotNull(userSettings.quietHours))),
      this.valkey.mget(people.map(idleKey)),
    ]);
    const chosen = new Map(rows.map((row) => [row.userId, row]));
    const quiet = new Map(schedules.map((row) => [row.userId, row.hours]));
    return Object.fromEntries(
      people
        .map((id, i) => [id, asStatus(chosen.get(id), quiet.get(id), idle[i] !== null)] as const)
        .filter(([id, status]) => id === userId || status.quiet || !isPlain(statusNow(status))),
    );
  }

  /** Choose a status. Available with nothing to say is no status at all, but at a quiet time: then it's what they'd rather be until that's over. */
  async set(userId: string, input: z.output<typeof StatusInput>): Promise<PersonStatus> {
    const { userStatus } = schema;
    if (input.kind === "available" && !input.message && !inQuietHours(await this.scheduleOf(userId))) await this.handle.db.delete(userStatus).where(eq(userStatus.userId, userId));
    else {
      const values = { kind: input.kind, message: input.message, until: input.until ? new Date(input.until) : null, updatedAt: new Date() };
      await this.handle.db.insert(userStatus).values({ userId, ...values }).onConflictDoUpdate({ target: userStatus.userId, set: values });
    }
    return this.tell(userId);
  }

  /** Someone's own schedule, whole: nobody else is given it. */
  async quietHours(userId: string): Promise<QuietHours | null> {
    const kept = await this.scheduleOf(userId);
    return kept && { times: kept.times, zone: kept.zone };
  }

  async setQuietHours(userId: string, { times, zone }: QuietHours): Promise<QuietHours | null> {
    const { userSettings } = schema;
    const quietHours: KeptQuietHours | null = times.length ? { times, zone, since: new Date().toISOString() } : null;
    await this.handle.db.insert(userSettings).values({ userId, quietHours }).onConflictDoUpdate({ target: userSettings.userId, set: { quietHours } });
    await this.tell(userId);
    return quietHours && { times, zone };
  }

  private async scheduleOf(userId: string): Promise<KeptQuietHours | null> {
    const { userSettings } = schema;
    const [row] = await this.handle.db.select({ hours: userSettings.quietHours }).from(userSettings).where(eq(userSettings.userId, userId));
    return row?.hours ?? null;
  }

  /** One of their tabs stopped being used, is used again, opened or closed: see what that makes of them, once it settles. */
  tabsChanged(userId: string): void {
    clearTimeout(this.settling.get(userId));
    const timer = setTimeout(() => {
      this.settling.delete(userId);
      void this.settle(userId).catch((error: unknown) => this.logger.warn(`status: ${String(error)}`));
    }, SETTLE_MS);
    timer.unref();
    this.settling.set(userId, timer);
  }

  private async settle(userId: string): Promise<void> {
    const tabs = await this.openTabs(userId);
    const idle = tabs.length > 0 && tabs.every(Boolean);
    const was = idle ? await this.valkey.set(idleKey(userId), "1", "EX", IDLE_SECONDS, "GET") : (await this.valkey.del(idleKey(userId))) > 0;
    if (Boolean(was) !== idle) await this.tell(userId);
  }

  /** Read again and told, so two devices choosing at once both end with what was kept. */
  private async tell(userId: string): Promise<PersonStatus> {
    const [[row], hours, idle, people] = await Promise.all([
      this.handle.db.select().from(schema.userStatus).where(eq(schema.userStatus.userId, userId)),
      this.scheduleOf(userId),
      this.valkey.exists(idleKey(userId)),
      this.seenBy(userId),
    ]);
    const status = asStatus(row, hours, idle > 0);
    this.push?.([userId, ...people], { userId, status });
    return status;
  }

  /** Everyone who shares a room with them, and so sees their status, and they theirs. */
  private async seenBy(userId: string): Promise<string[]> {
    const mine = alias(schema.roomMembers, "mine");
    const theirs = alias(schema.roomMembers, "theirs");
    const rows = await this.handle.db
      .selectDistinct({ id: theirs.userId })
      .from(mine)
      .innerJoin(theirs, eq(theirs.roomId, mine.roomId))
      .where(
        and(
          eq(mine.userId, userId),
          eq(mine.status, "active"),
          ne(mine.role, "candidate"),
          eq(theirs.status, "active"),
          ne(theirs.role, "candidate"),
          ne(theirs.userId, userId),
        ),
      );
    return rows.map((row) => row.id);
  }
}

type Chosen = Pick<typeof schema.userStatus.$inferSelect, "kind" | "message" | "until" | "updatedAt">;

/** What's kept about someone, as those who read it want it. One that's over says nothing any more, but when it was chosen still counts at a quiet time. */
export function asStatus(row: Chosen | null | undefined, hours: KeptQuietHours | null | undefined, idle = false, now = new Date()): PersonStatus {
  const over = Boolean(row?.until && row.until <= now);
  return {
    ...(row && !over ? { kind: row.kind, message: row.message, until: row.until?.toISOString() ?? null } : { kind: "available", message: "", until: null }),
    idle,
    quiet: quietSpan(hours, row ? { kind: row.kind, at: row.updatedAt, until: row.until } : null, now.getTime()),
  };
}
