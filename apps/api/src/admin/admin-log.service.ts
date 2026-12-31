/**
 * The server's own log for its admins: what they did, what happened to people's accounts, and the agents people connected. It's read from the audit log.
 * What people do in an organisation's rooms stays with that organisation's owners and admins (audit.controller.ts), and isn't in here.
 */
import type { AdminLocks, AdminLogActions, AdminLogExportQuery, AdminLogItem, AdminLogKind, AdminLogPage, AdminLogQuery } from "@codechatter/contracts";
import { schema, type DbHandle } from "@codechatter/db";
import { Inject, Injectable, Logger } from "@nestjs/common";
import { and, desc, eq, gte, ilike, like, lt, lte, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { Response } from "express";

import { auditCsvCell, streamEventsCsv } from "../audit/audit-csv.js";
import { DB } from "../infra/tokens.js";

const { auditEvents: events, user } = schema;

/** Written word for word as the index on it is (db: `audit_events_server_log`), or Postgres reads the whole table instead. */
const SERVERS_OWN = sql`(${events.orgId} is null or ${events.action} like 'account.%' or ${events.action} in ('agent.connect', 'agent.disconnect'))`;
/** A ban is in here as the admin's own act (`instance.user.ban`); this is what the person's organisations are told of it. */
const NOT_THEIR_COPY = sql`${events.action} <> 'account.ban'`;
/** What happens to an account is written, within moments, in the log of each organisation its owner is in: only the first of those is shown. */
const NOT_AGAIN = sql`not exists (
  select 1 from audit_events first
  where first.target_id = ${events.targetId} and first.action = ${events.action} and first.id < ${events.id}
    and first.created_at between ${events.createdAt} - interval '5 seconds' and ${events.createdAt} + interval '5 seconds'
    and first.org_id is distinct from ${events.orgId}
    and first.actor_id is not distinct from ${events.actorId} and first.ip is not distinct from ${events.ip} and first.user_agent is not distinct from ${events.userAgent})`;

const KINDS: Record<AdminLogKind, SQL> = { admins: like(events.action, "instance.%"), accounts: like(events.action, "account.%"), agents: like(events.action, "agent.%") };
const ADDRESSES_SHOWN = 50;

const literal = (value: string) => value.replace(/[\\%_]/g, "\\$&");

const CSV_HEADER = ["Time", "Action", "Who", "Who's email", "To whom", "Their email", "Target type", "Target", "Details", "IP", "User agent"];
const csvRow = (cells: Array<string | null | undefined>) => `${cells.map(auditCsvCell).join(",")}\r\n`;
const csvEvent = (item: AdminLogItem) => csvRow([item.at, item.action, item.actor?.name, item.actor?.email, item.about?.name, item.about?.email, item.targetType, item.targetId, item.data && JSON.stringify(item.data), item.ip, item.userAgent]);

@Injectable()
export class AdminLogService {
  private readonly logger = new Logger(AdminLogService.name);

  constructor(@Inject(DB) private readonly handle: DbHandle) {}

  async list(query: AdminLogQuery): Promise<AdminLogPage> {
    const actor = alias(user, "actor");
    const about = alias(user, "about");
    const person = `%${literal(query.person)}%`;
    const rows = await this.handle.db.select({
      id: events.id, at: events.createdAt, action: events.action,
      actor: { id: actor.id, name: actor.name, email: actor.email },
      about: { id: about.id, name: about.name, email: about.email },
      targetType: events.targetType, targetId: events.targetId, data: events.data, ip: events.ip, userAgent: events.userAgent,
    }).from(events)
      .leftJoin(actor, eq(events.actorId, actor.id))
      .leftJoin(about, and(eq(events.targetType, "user"), eq(events.targetId, about.id)))
      .where(and(
        SERVERS_OWN, NOT_THEIR_COPY, NOT_AGAIN,
        query.kind && KINDS[query.kind],
        query.action ? eq(events.action, query.action) : undefined,
        // Someone whose account is gone has no name left to look for, only the id their events carry.
        query.person ? or(ilike(actor.name, person), ilike(actor.email, person), ilike(about.name, person), ilike(about.email, person), eq(events.targetId, query.person)) : undefined,
        query.address ? (/[.:]$/.test(query.address) ? ilike(events.ip, `${literal(query.address)}%`) : eq(events.ip, query.address)) : undefined,
        query.from ? gte(events.createdAt, new Date(query.from)) : undefined,
        query.to ? lte(events.createdAt, new Date(query.to)) : undefined,
        query.before ? lt(events.id, query.before) : undefined,
      ))
      .orderBy(desc(events.id))
      .limit(query.limit + 1);
    const items = rows.slice(0, query.limit).map((row): AdminLogItem => ({ ...row, at: row.at.toISOString(), data: withoutTheirPlace(row.data) }));
    return { items, next: rows.length > query.limit ? items.at(-1)?.id ?? null : null };
  }

  /** The same events as a file for a spreadsheet, a page at a time. Taking it is in the log, too, with what was asked for. */
  async csv(response: Response, query: AdminLogExportQuery, by: { actorId: string; ip: string | null; userAgent: string | null }): Promise<void> {
    const { person, address, ...rest } = query;
    await this.handle.db.insert(events).values({ orgId: null, action: "instance.log.export", ...by, data: { ...rest, ...(person && { person }), ...(address && { address }) } });
    response.setHeader("Content-Type", "text/csv; charset=utf-8");
    response.setHeader("Content-Disposition", `attachment; filename="server-log-${new Date().toISOString().slice(0, 10)}.csv"`);
    let more = false;
    // The BOM is for Excel, which reads the file as UTF-8 with it.
    await streamEventsCsv(response, async (before, limit) => {
      const page = await this.list({ ...query, before, limit });
      more = page.next !== null;
      return page.items;
    }, { head: `\uFEFF${csvRow(CSV_HEADER)}`, row: csvEvent, truncated: () => more, onError: () => this.logger.error("The server log's CSV failed after it had begun.") });
  }

  async actions(): Promise<AdminLogActions> {
    const rows = await this.handle.db.selectDistinct({ action: events.action }).from(events).where(and(SERVERS_OWN, NOT_THEIR_COPY)).orderBy(events.action);
    return { actions: rows.map((row) => row.action) };
  }

  /** The addresses that locked the most accounts first: one with many is somebody guessing passwords. */
  async locks(days: number): Promise<AdminLocks> {
    const accounts = sql<number>`count(distinct ${events.targetId})`.mapWith(Number);
    const rows = await this.handle.db.select({
      ip: events.ip, accounts, locks: sql<number>`count(*)`.mapWith(Number),
      latest: sql<string>`max(${events.createdAt})`, total: sql<number>`count(*) over ()`.mapWith(Number),
    }).from(events)
      .where(and(SERVERS_OWN, NOT_AGAIN, eq(events.action, "account.locked"), gte(events.createdAt, new Date(Date.now() - days * 24 * 3600 * 1000))))
      .groupBy(events.ip)
      .orderBy(desc(accounts), desc(sql`max(${events.createdAt})`))
      .limit(ADDRESSES_SHOWN);
    return { days, total: rows[0]?.total ?? 0, items: rows.map(({ ip, accounts: n, locks, latest }) => ({ ip, accounts: n, locks, latest: new Date(latest).toISOString() })) };
  }
}

/** Whether they run the organisation whose copy this is says nothing here, where no organisation is named. */
function withoutTheirPlace(data: Record<string, unknown> | null): Record<string, unknown> | null {
  if (!data) return null;
  const { manages: _, ...rest } = data;
  return Object.keys(rest).length ? rest : null;
}
