/** What each organisation's rooms use, tallied by day as it happens, and read for its Usage page and its month's limits. */
import { daysOf, monthOf, type OrgUsage, type RoomUsageCounts, type OrgPolicy, type SandboxHoursReport, type UsageCounts } from "@codechatter/contracts";
import { schema, type DbHandle } from "@codechatter/db";
import { Inject, Injectable, Logger } from "@nestjs/common";
import { and, eq, gte, inArray, ne, sql } from "drizzle-orm";

import { DB } from "../infra/tokens.js";
import { LimitAlerts } from "./limit-alerts.js";

export type UsageKind = "run" | "tests" | "ai" | "ai-code";
/** The one kind that's nobody's: how long the room's sandbox was up, from the runner's reports. */
const SANDBOX = "sandbox";
const SHOWN = 10;

type Sums = { runs: number; ms: number; requests: number; tokens: number; up: number };
const counts = (row: Sums | undefined): UsageCounts => ({ runs: Number(row?.runs ?? 0), runSeconds: Math.round(Number(row?.ms ?? 0) / 1000), aiRequests: Number(row?.requests ?? 0), aiTokens: Number(row?.tokens ?? 0) });
const roomCounts = (row: Sums | undefined): RoomUsageCounts => ({ ...counts(row), sandboxSeconds: Math.round(Number(row?.up ?? 0) / 1000) });

@Injectable()
export class OrgUsageService {
  private readonly logger = new Logger(OrgUsageService.name);

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly limits: LimitAlerts,
  ) {}

  /** Count one thing done in a room. Losing a count is logged, never allowed to fail what was counted. */
  async add(roomId: string, userId: string | null, kind: UsageKind, used: { ms?: number; tokens?: number; estimated?: boolean } = {}, now = new Date()): Promise<void> {
    const ms = Math.max(0, Math.round(used.ms ?? 0));
    const tokens = Math.max(0, Math.round(used.tokens ?? 0));
    try {
      const [counted] = await this.handle.db.execute<{ org_id: string }>(sql`
        insert into usage_daily (org_id, day, kind, room_id, user_id, count, ms, tokens, estimated)
        select r.org_id, ${now.toISOString().slice(0, 10)}::date, ${kind}, r.id, ${userId ?? ""}, 1, ${ms}, ${tokens}, ${used.estimated ?? false} from rooms r where r.id = ${roomId}
        on conflict (org_id, day, kind, room_id, user_id) do update set
          count = usage_daily.count + 1, ms = usage_daily.ms + excluded.ms, tokens = usage_daily.tokens + excluded.tokens, estimated = usage_daily.estimated or excluded.estimated
        returning org_id`);
      const orgId = counted?.org_id;
      if (orgId && tokens > 0 && (kind === "ai" || kind === "ai-code")) await this.limits.check("org.ai-budget", orgId, () => this.aiTokensThisMonth(orgId, now), now);
    } catch (error) {
      this.logger.warn(`usage not counted (${kind} in ${roomId}): ${String(error)}`);
    }
  }

  /** Count how long rooms' sandboxes were up. A room deleted since is left out, as nobody can say whose it was. */
  async addSandboxes(report: SandboxHoursReport, now = new Date()): Promise<void> {
    const rows = sql.join(report.rooms.map(({ room, ms }) => sql`(${room}::text, ${ms}::bigint)`), sql`, `);
    const counted = await this.handle.db.execute<{ org_id: string }>(sql`
      insert into usage_daily (org_id, day, kind, room_id, user_id, count, ms)
      select r.org_id, ${report.day}::date, ${SANDBOX}, r.id, '', 1, sum(up.ms) from (values ${rows}) as up (room, ms) join rooms r on r.id = up.room group by r.org_id, r.id
      on conflict (org_id, day, kind, room_id, user_id) do update set count = usage_daily.count + 1, ms = usage_daily.ms + excluded.ms
      returning org_id`);
    for (const orgId of new Set(counted.map((row) => row.org_id))) {
      await this.limits.check("org.sandbox-hours", orgId, async () => (await this.sandboxSecondsThisMonth(orgId, now)) / 3600, now);
    }
  }

  /** How long its rooms' sandboxes were up since the calendar month began (UTC), added together. */
  async sandboxSecondsThisMonth(orgId: string, now = new Date()): Promise<number> {
    const { usageDaily: usage } = schema;
    const [row] = await this.handle.db
      .select({ ms: sql<string>`coalesce(sum(${usage.ms}), 0)` })
      .from(usage)
      .where(and(eq(usage.orgId, orgId), gte(usage.day, monthOf(now).from), eq(usage.kind, SANDBOX)));
    return Math.round(Number(row?.ms ?? 0) / 1000);
  }

  /** AI tokens since the calendar month began (UTC). */
  async aiTokensThisMonth(orgId: string, now = new Date()): Promise<number> {
    const { usageDaily: usage } = schema;
    const [row] = await this.handle.db
      .select({ tokens: sql<string>`coalesce(sum(${usage.tokens}), 0)` })
      .from(usage)
      .where(and(eq(usage.orgId, orgId), gte(usage.day, monthOf(now).from), inArray(usage.kind, ["ai", "ai-code"])));
    return Number(row?.tokens ?? 0);
  }

  async read(orgId: string, period: number, limits: Pick<OrgPolicy, "aiMonthlyTokens" | "sandboxMonthlyHours">, now = new Date()): Promise<OrgUsage> {
    const { usageDaily: usage, rooms, user } = schema;
    const { db } = this.handle;
    const days = daysOf(period, now);
    const within = and(eq(usage.orgId, orgId), gte(usage.day, days[0]!));
    const sums = {
      runs: sql<number>`coalesce(sum(${usage.count}) filter (where ${usage.kind} in ('run', 'tests')), 0)`,
      ms: sql<number>`coalesce(sum(${usage.ms}) filter (where ${usage.kind} <> ${SANDBOX}), 0)`,
      up: sql<number>`coalesce(sum(${usage.ms}) filter (where ${usage.kind} = ${SANDBOX}), 0)`,
      requests: sql<number>`coalesce(sum(${usage.count}) filter (where ${usage.kind} in ('ai', 'ai-code')), 0)`,
      tokens: sql<number>`coalesce(sum(${usage.tokens}), 0)`,
    };
    const people = sql<number>`count(distinct ${usage.userId}) filter (where ${usage.userId} <> '')`;
    const most = [sql`sum(${usage.tokens}) desc`, sql`sum(${usage.count}) filter (where ${usage.kind} <> ${SANDBOX}) desc nulls last`, sql`sum(${usage.ms}) desc`] as const;
    const [byDay, [all], byRoom, byPerson, monthTokens, monthSandboxes] = await Promise.all([
      db.select({ day: usage.day, people, ...sums }).from(usage).where(within).groupBy(usage.day),
      db.select({ people, rooms: sql<number>`count(distinct ${usage.roomId})`, estimated: sql<boolean>`coalesce(bool_or(${usage.estimated}), false)`, ...sums }).from(usage).where(within),
      db.select({ id: usage.roomId, name: rooms.name, ...sums }).from(usage).leftJoin(rooms, eq(rooms.id, usage.roomId)).where(within).groupBy(usage.roomId, rooms.name).orderBy(...most).limit(SHOWN),
      db.select({ id: usage.userId, name: user.name, ...sums }).from(usage).leftJoin(user, eq(user.id, usage.userId)).where(and(within, ne(usage.kind, SANDBOX))).groupBy(usage.userId, user.name).orderBy(...most).limit(SHOWN),
      this.aiTokensThisMonth(orgId, now),
      this.sandboxSecondsThisMonth(orgId, now),
    ]);
    const found = new Map(byDay.map((row) => [row.day, row]));
    return {
      days: days.map((day) => ({ day, people: Number(found.get(day)?.people ?? 0), ...roomCounts(found.get(day)) })),
      totals: { ...roomCounts(all), people: Number(all?.people ?? 0), rooms: Number(all?.rooms ?? 0) },
      rooms: byRoom.map((row) => ({ id: row.id, name: row.name, ...roomCounts(row) })),
      people: byPerson.map((row) => ({ id: row.id || null, name: row.name, ...counts(row) })),
      estimated: all?.estimated === true,
      month: { aiTokens: monthTokens, budget: limits.aiMonthlyTokens, sandboxSeconds: monthSandboxes, sandboxHours: limits.sandboxMonthlyHours, resetsAt: monthOf(now).resetsAt },
    };
  }
}
