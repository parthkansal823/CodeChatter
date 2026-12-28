/** Queue organisation audit events and deliver them later with pinned networking and durable retries. */
import {
  browserName, FORMAT_MISFIT, fitsFormat, SECURITY_HANDLED, SECURITY_REOPENED, securityLevel, securityWords,
  type WebhookDelivery, type WebhookDeliveryPage, type WebhookHeader, type WebhookInput, type WebhookItem, type WebhookPatch, type WebhookPayload,
} from "@codechatter/contracts";
import { schema, type DbHandle } from "@codechatter/db";
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, Logger, NotFoundException, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { and, desc, eq, inArray, isNull, lt, lte, or, sql } from "drizzle-orm";
import { randomBytes, randomUUID } from "node:crypto";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { performance } from "node:perf_hooks";

import type { AuditEntry } from "../audit/audit.service.js";
import type { Env } from "../config/env.js";
import { SecretBox } from "../vault/secret-box.js";
import { BlockedTargetError, InvalidTargetError, parseInternetUrl, UnresolvedHostError, vetTarget, type Resolver, type VettedTarget } from "../http-studio/ssrf-guard.js";
import { transport } from "../http-studio/transport.js";
import { DB, ENV } from "../infra/tokens.js";
import { webhookAttempts } from "../metrics/metrics.js";
import { ocsfFinding, ocsfPing, type SecurityFact } from "./ocsf.js";
import { sign } from "./signature.js";

type Hook = typeof schema.webhooks.$inferSelect;
type Delivery = typeof schema.webhookDeliveries.$inferSelect;
type LastDelivery = WebhookItem["lastDelivery"];
/** An audit event with where it came from, as the audit log has it. */
type Recorded = AuditEntry & { id?: string; createdAt?: Date; ip?: string | null; userAgent?: string | null };
type Outgoing = { event: string; payload: Record<string, unknown> };
export const RETRY_MS = [60_000, 5 * 60_000, 30 * 60_000, 2 * 60 * 60_000, 6 * 60 * 60_000] as const;
/** What a delivery that waited too long for a paused webhook says. */
export const EXPIRED = "Expired while the webhook was paused";
const MAX_ATTEMPTS = RETRY_MS.length + 1;
const PAGE = 50;

/** Bound DNS as well as HTTP; the connection always uses the address just checked. */
async function resolveAll(host: string, timeoutMs = 10_000) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      lookup(host, { all: true, verbatim: true }),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("DNS lookup timed out.")), timeoutMs); timer.unref(); }),
    ]);
  } finally { clearTimeout(timer); }
}

@Injectable()
export class WebhooksService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WebhooksService.name);
  private readonly workerId = randomUUID();
  private timer: ReturnType<typeof setInterval> | null = null;
  private inFlight: Promise<void> | null = null;
  private stopping = false;
  private cleanupAfter = 0;

  constructor(@Inject(DB) private readonly handle: DbHandle, @Inject(ENV) private readonly env: Env, private readonly secrets: SecretBox) {}

  onModuleInit() {
    this.timer = setInterval(() => void this.runWorker(), 5000);
    this.timer.unref();
  }

  async onModuleDestroy() {
    this.stopping = true;
    if (this.timer) clearInterval(this.timer);
    await this.inFlight;
  }

  async list(orgId: string, userId: string): Promise<{ items: WebhookItem[] }> {
    await this.requireAdmin(orgId, userId);
    const hooks = await this.handle.db.select().from(schema.webhooks).where(eq(schema.webhooks.orgId, orgId)).orderBy(desc(schema.webhooks.createdAt));
    if (!hooks.length) return { items: [] };
    const d = schema.webhookDeliveries;
    const recent = await this.handle.db.selectDistinctOn([d.webhookId], {
      webhookId: d.webhookId, status: d.status, lastStatusCode: d.lastStatusCode, createdAt: d.createdAt,
    }).from(d).where(inArray(d.webhookId, hooks.map((hook) => hook.id))).orderBy(d.webhookId, desc(d.createdAt), desc(d.id));
    return { items: hooks.map((hook) => {
      const last = recent.find((row) => row.webhookId === hook.id);
      return this.item(hook, last ? { status: last.status, lastStatusCode: last.lastStatusCode, createdAt: last.createdAt.toISOString() } : null);
    }) };
  }

  async create(orgId: string, userId: string, input: WebhookInput): Promise<{ webhook: WebhookItem; secret: string }> {
    await this.requireAdmin(orgId, userId);
    const { header, ...rest } = input;
    const target = await this.savedTarget(input.url);
    const secret = randomBytes(32).toString("base64url");
    const [row] = await this.handle.db.insert(schema.webhooks).values({
      orgId, createdBy: userId, ...rest, ...this.sealedHeader(orgId, header), url: this.handle.vault.sealText("webhook-url", orgId, target.url.href), privateTestOwner: target.privateTestOwner,
      secretSealed: this.secrets.seal("webhook", orgId, secret),
    }).returning();
    return { webhook: this.item(row!), secret };
  }

  async update(orgId: string, userId: string, id: string, input: WebhookPatch): Promise<WebhookItem> {
    await this.requireAdmin(orgId, userId);
    const old = await this.find(orgId, id);
    if (!fitsFormat(input.format ?? old.format, input.events ?? old.events)) throw new BadRequestException(FORMAT_MISFIT);
    const target = input.url !== undefined ? await this.savedTarget(input.url) : undefined;
    // Its value can't be read here, so it mustn't be had by sending it somewhere else either.
    if (target && old.headerSealed && input.header === undefined && target.url.origin !== this.originOf(old)) {
      throw new BadRequestException(`This webhook signs in with a ${old.headerName} header, and the address is on another server now. Enter the header's value again, or take it away.`);
    }
    // Re-enabling a normal hook rechecks its current DNS answers as well.
    if (input.active === true && !target) {
      try { await this.deliveryTarget(old); }
      catch (error) { throw new BadRequestException(error instanceof Error ? error.message : "That webhook URL cannot be reached safely."); }
    }
    const row = await this.handle.db.transaction(async (tx) => {
      const [current] = await tx.select({ active: schema.webhooks.active }).from(schema.webhooks)
        .where(and(eq(schema.webhooks.id, id), eq(schema.webhooks.orgId, orgId))).limit(1).for("update");
      if (!current) throw new NotFoundException("That webhook doesn't exist in this organisation.");
      if (input.active === true && !current.active) {
        const d = schema.webhookDeliveries;
        await tx.update(d).set({
          // Keep an in-flight lease until its owner finishes: manual redelivery must not overlap that request.
          status: "failed", lastError: EXPIRED, nextAttemptAt: null,
        }).where(and(eq(d.webhookId, id), eq(d.status, "pending"), lt(d.createdAt, sql`now() - interval '24 hours'`)));
      }
      const { url: _, header, ...rest } = input;
      const [updated] = await tx.update(schema.webhooks).set({
        ...rest, ...(header !== undefined && this.sealedHeader(orgId, header)), ...(target && { url: this.handle.vault.sealText("webhook-url", orgId, target.url.href), privateTestOwner: target.privateTestOwner }), updatedAt: new Date(),
      }).where(and(eq(schema.webhooks.id, id), eq(schema.webhooks.orgId, orgId))).returning();
      return updated!;
    });
    return this.item(row);
  }

  async remove(orgId: string, userId: string, id: string): Promise<WebhookItem> {
    await this.requireAdmin(orgId, userId);
    const [row] = await this.handle.db.delete(schema.webhooks).where(and(eq(schema.webhooks.id, id), eq(schema.webhooks.orgId, orgId))).returning();
    if (!row) throw new NotFoundException("That webhook doesn't exist in this organisation.");
    return this.item(row);
  }

  async rotateSecret(orgId: string, userId: string, id: string): Promise<{ secret: string }> {
    await this.requireAdmin(orgId, userId);
    const secret = randomBytes(32).toString("base64url");
    const rows = await this.handle.db.update(schema.webhooks).set({ secretSealed: this.secrets.seal("webhook", orgId, secret), updatedAt: new Date() })
      .where(and(eq(schema.webhooks.id, id), eq(schema.webhooks.orgId, orgId))).returning({ id: schema.webhooks.id });
    if (!rows.length) throw new NotFoundException("That webhook doesn't exist in this organisation.");
    return { secret };
  }

  async test(orgId: string, userId: string, id: string): Promise<WebhookDelivery> {
    await this.requireAdmin(orgId, userId);
    const hook = await this.find(orgId, id);
    if (!hook.active) throw new BadRequestException("Enable this webhook before sending a test.");
    const payload = hook.format === "ocsf"
      ? ocsfPing(randomUUID(), new Date(), await this.organisation(orgId), this.securityPage(orgId))
      : await this.payload({ orgId, actorId: userId, action: "ping", data: {} });
    const [row] = await this.handle.db.insert(schema.webhookDeliveries).values({ webhookId: id, event: "ping", payload }).returning();
    return this.delivery(row!);
  }

  async deliveries(orgId: string, userId: string, id: string, before?: string): Promise<WebhookDeliveryPage> {
    await this.requireAdmin(orgId, userId);
    await this.find(orgId, id);
    const d = schema.webhookDeliveries;
    let cursor;
    if (before) {
      [cursor] = await this.handle.db.select({ id: d.id, createdAt: d.createdAt }).from(d).where(and(eq(d.webhookId, id), eq(d.id, before))).limit(1);
      if (!cursor) throw new BadRequestException("That delivery cursor doesn't belong to this webhook.");
    }
    const rows = await this.handle.db.select().from(d).where(and(eq(d.webhookId, id), cursor
      ? or(lt(d.createdAt, cursor.createdAt), and(eq(d.createdAt, cursor.createdAt), lt(d.id, cursor.id))) : undefined))
      .orderBy(desc(d.createdAt), desc(d.id)).limit(PAGE + 1);
    const items = rows.slice(0, PAGE).map((row) => this.delivery(row));
    return { items, next: rows.length > PAGE ? items.at(-1)!.id : null };
  }

  async redeliver(orgId: string, userId: string, id: string, deliveryId: string): Promise<WebhookDelivery> {
    await this.requireAdmin(orgId, userId);
    const hook = await this.find(orgId, id);
    if (!hook.active) throw new BadRequestException("Enable this webhook before redelivering an event.");
    const d = schema.webhookDeliveries;
    // The worker no longer holds a row lock during HTTP; do not reset a live lease.
    const [row] = await this.handle.db.update(d).set({ status: "pending", attempts: 0, nextAttemptAt: new Date(), deliveredAt: null, lockedBy: null, lockedUntil: null })
      .where(and(eq(d.webhookId, id), eq(d.id, deliveryId), or(isNull(d.lockedUntil), lte(d.lockedUntil, sql`now()`)))).returning();
    if (!row) {
      const [existing] = await this.handle.db.select({ id: d.id }).from(d).where(and(eq(d.webhookId, id), eq(d.id, deliveryId))).limit(1);
      if (existing) throw new ConflictException("That delivery is being sent. Wait for this attempt to finish.");
      throw new NotFoundException("That delivery doesn't belong to this webhook.");
    }
    return this.delivery(row);
  }

  async queue(entry: Recorded): Promise<void> {
    if (!entry.orgId) return;
    const orgId = entry.orgId;
    const w = schema.webhooks;
    const level = securityLevel(entry.action, entry.data);
    const forSecurity = level !== null || entry.action === SECURITY_HANDLED || entry.action === SECURITY_REOPENED;
    const hooks = (await this.handle.db.select({ id: w.id, events: w.events, format: w.format }).from(w).where(and(eq(w.orgId, orgId), eq(w.active, true))))
      .filter(({ events }) => events.includes("*") || events.includes(entry.action) || (forSecurity && events.includes("security")));
    if (!hooks.length) return;
    // Resolve names before opening a transaction: these lookups must
    // not wait for a second pool connection while the queue holds the first.
    const payload = await this.payload(entry);
    const findings = hooks.some(({ format }) => format === "ocsf") ? await this.findings({ ...entry, orgId, id: payload.id }) : [];
    const outgoing = ({ events, format }: (typeof hooks)[number]): Outgoing[] => {
      if (format === "ocsf") return findings.map((one) => ({ event: entry.action, payload: one }));
      const watching = level !== null && events.includes("security");
      const security = watching && { security: { level, ...securityWords(entry.action, entry.data), ip: entry.ip ?? null, browser: entry.userAgent ? browserName(entry.userAgent) : null } };
      return [{ event: entry.action, payload: { ...payload, ...security } }];
    };
    await this.handle.db.transaction(async (tx) => {
      // Keep subscriptions stable until the insert commits. Deleting one hook
      // concurrently must not abort deliveries to every other matching hook.
      const kept = await tx.select({ id: w.id }).from(w).where(and(inArray(w.id, hooks.map(({ id }) => id)), eq(w.active, true))).for("share");
      const rows = hooks.filter(({ id }) => kept.some((one) => one.id === id)).flatMap((hook) => outgoing(hook).map((one) => ({ webhookId: hook.id, ...one })));
      if (rows.length) await tx.insert(schema.webhookDeliveries).values(rows);
    });
  }

  /** The event in OCSF; or, when somebody looked at some, each of those again as closed (or open). */
  private async findings(entry: Recorded & { orgId: string; id: string }): Promise<Record<string, unknown>[]> {
    const link = this.securityPage(entry.orgId);
    const at = entry.createdAt ?? new Date();
    if (entry.action !== SECURITY_HANDLED && entry.action !== SECURITY_REOPENED) return (await this.facts(entry.orgId, [{ ...entry, createdAt: at }])).map((fact) => ocsfFinding(fact, link));
    const ids = Array.isArray(entry.data?.events) ? entry.data.events.filter((id): id is string => typeof id === "string") : [];
    if (!ids.length) return [];
    const e = schema.auditEvents;
    const events = await this.handle.db.select().from(e).where(and(eq(e.orgId, entry.orgId), inArray(e.id, ids)));
    const [by] = entry.actorId ? await this.people([entry.actorId]) : [];
    const note = typeof entry.data?.note === "string" ? entry.data.note : null;
    return (await this.facts(entry.orgId, events)).map((fact) => ocsfFinding(fact, link, { id: entry.id, at, by: by ?? null, note, open: entry.action === SECURITY_REOPENED }));
  }

  /** Those that matter to a security team, with the names of whom and what they're about. */
  private async facts(orgId: string, events: (Omit<Recorded, "id" | "createdAt" | "targetType" | "targetId" | "data"> & { id: string; createdAt: Date; targetType?: string | null; targetId?: string | null; data?: unknown })[]): Promise<SecurityFact[]> {
    const { rooms } = schema;
    const about = (event: (typeof events)[number], type: string) => (event.targetType === type && event.targetId ? [event.targetId] : []);
    const [org, people, places] = await Promise.all([
      this.organisation(orgId),
      this.people(events.flatMap((event) => [...(event.actorId ? [event.actorId] : []), ...about(event, "user")])),
      this.handle.db.select({ id: rooms.id, name: rooms.name }).from(rooms).where(inArray(rooms.id, events.flatMap((event) => about(event, "room")))),
    ]);
    return events.flatMap((event): SecurityFact[] => {
      const data = (event.data ?? {}) as Record<string, unknown>;
      const level = securityLevel(event.action, data);
      if (!level) return [];
      const [person] = about(event, "user");
      return [{
        id: event.id, action: event.action, at: event.createdAt, level, org, data, ip: event.ip ?? null, userAgent: event.userAgent ?? null,
        actor: people.find(({ id }) => id === event.actorId) ?? null,
        about: person && person !== event.actorId ? (people.find(({ id }) => id === person) ?? { id: person, name: "Somebody who left" }) : null,
        target: event.targetType && event.targetId ? { type: event.targetType, id: event.targetId, name: places.find(({ id }) => id === event.targetId)?.name } : null,
      }];
    });
  }

  private async people(ids: string[]): Promise<{ id: string; name: string }[]> {
    return ids.length ? this.handle.db.select({ id: schema.user.id, name: schema.user.name }).from(schema.user).where(inArray(schema.user.id, [...new Set(ids)])) : [];
  }

  private async organisation(id: string): Promise<{ id: string; name: string }> {
    const [org] = await this.handle.db.select({ id: schema.organization.id, name: schema.organization.name }).from(schema.organization).where(eq(schema.organization.id, id)).limit(1);
    return org ?? { id, name: id };
  }

  private securityPage(orgId: string): string { return new URL(`/settings/security?org=${encodeURIComponent(orgId)}`, this.env.APP_URL).href; }

  private sealedHeader(orgId: string, header: WebhookHeader | null) {
    return { headerName: header?.name ?? null, headerSealed: header ? this.secrets.seal("webhook-header", orgId, header.value) : null };
  }

  private originOf(hook: Hook): string | null {
    const url = this.handle.vault.readText("webhook-url", hook.orgId, hook.url, null);
    return url && URL.canParse(url) ? new URL(url).origin : null;
  }

  /** Only one tick per process; short PostgreSQL claims coordinate leases across instances. */
  async runWorker(): Promise<void> {
    if (this.stopping || this.inFlight) return;
    this.inFlight = this.work().catch(() => this.logger.warn("Webhook worker database operation failed."));
    try { await this.inFlight; } finally { this.inFlight = null; }
  }

  private async work(): Promise<void> {
    // Retention failures must not prevent delivery, and even failed cleanup attempts run at most hourly.
    if (Date.now() >= this.cleanupAfter) {
      this.cleanupAfter = Date.now() + 60 * 60_000;
      await this.cleanup().catch(() => this.logger.warn("Webhook retention cleanup failed."));
    }
    await this.batch();
  }

  private async cleanup(): Promise<void> {
    const d = schema.webhookDeliveries;
    const days = this.env.WEBHOOK_DELIVERY_RETENTION_DAYS ?? 30;
    const until = performance.now() + 5000;
    let removed: { id: string }[];
    do {
      const expired = this.handle.db.select({ id: d.id }).from(d)
        .where(and(inArray(d.status, ["delivered", "failed"]), lt(d.createdAt, sql`now() - ${days} * interval '1 day'`)))
        .orderBy(d.createdAt, d.id).limit(1000).for("update", { skipLocked: true });
      // Each batch autocommits independently, releasing its locks before the next one.
      removed = await this.handle.db.delete(d).where(inArray(d.id, expired)).returning({ id: d.id });
      if (removed.length === 1000 && performance.now() < until) await new Promise<void>((resolve) => setImmediate(resolve));
    } while (!this.stopping && removed.length === 1000 && performance.now() < until);
  }

  private async batch(): Promise<void> {
    const d = schema.webhookDeliveries;
    const w = schema.webhooks;
    const rows = await this.handle.db.transaction(async (tx) => {
      const due = tx.select({ id: d.id }).from(d).innerJoin(w, eq(d.webhookId, w.id))
        .where(and(eq(d.status, "pending"), lte(d.nextAttemptAt, sql`now()`), eq(w.active, true),
          or(isNull(d.lockedUntil), lte(d.lockedUntil, sql`now()`)),
          or(isNull(w.privateTestOwner), eq(w.privateTestOwner, this.workerId))))
        .orderBy(d.nextAttemptAt, d.id).limit(20).for("update", { of: d, skipLocked: true });
      const claimed = await tx.update(d).set({ lockedBy: this.workerId, lockedUntil: sql`now() + interval '60 seconds'` })
        .where(inArray(d.id, due)).returning();
      if (!claimed.length) return [];
      const hooks = await tx.select().from(w).where(inArray(w.id, [...new Set(claimed.map((delivery) => delivery.webhookId))]));
      return claimed.flatMap((delivery) => {
        const hook = hooks.find((hook) => hook.id === delivery.webhookId);
        return hook ? [{ delivery, hook }] : [];
      });
    });
    // All twenty requests start together, each with a ten-second DNS+HTTP budget,
    // well inside the sixty-second lease. No pooled transaction spans the network.
    await Promise.all(rows.map(async ({ delivery, hook }) => {
      try {
        const result = await this.send(hook, delivery);
        const attempts = delivery.attempts + 1;
        const delivered = result.statusCode !== null && result.statusCode >= 200 && result.statusCode < 300 && !result.error;
        webhookAttempts.inc({ outcome: delivered ? "delivered" : attempts >= MAX_ATTEMPTS ? "gave-up" : "failed" });
        const now = new Date();
        const recorded = await this.handle.db.update(d).set({
          attempts, status: delivered ? "delivered" : attempts >= MAX_ATTEMPTS ? "failed" : "pending",
          nextAttemptAt: delivered || attempts >= MAX_ATTEMPTS ? null : new Date(now.getTime() + RETRY_MS[attempts - 1]!),
          lastStatusCode: result.statusCode, lastError: result.error, lastResponse: result.response,
          deliveredAt: delivered ? now : null, attemptLog: [...delivery.attemptLog, { attempt: attempts, at: now.toISOString(), ...result }],
          lockedBy: null, lockedUntil: null,
        }).where(and(eq(d.id, delivery.id), eq(d.lockedBy, this.workerId), eq(d.status, "pending"))).returning({ id: d.id });
        if (!recorded.length) {
          // Resume may have expired this row during HTTP. Preserve that failure and its
          // history, releasing only our own lease; a reclaimed worker's lease stays intact.
          await this.handle.db.update(d).set({ lockedBy: null, lockedUntil: null }).where(and(
            eq(d.id, delivery.id), eq(d.lockedBy, this.workerId), eq(d.status, "failed"),
            eq(d.lastError, EXPIRED),
          ));
        }
      } catch {
        // A failed acknowledgement leaves only this lease recoverable; siblings still commit.
        this.logger.warn(`Webhook delivery ${delivery.id} could not be recorded; its lease will expire.`);
      }
    }));
  }

  private async send(hook: Hook, delivery: Delivery) {
    const began = performance.now();
    let statusCode: number | null = null;
    let response: string | null = null;
    let error: string | null = null;
    try {
      const target = await this.deliveryTarget(hook, 10_000);
      const secret = this.secrets.open("webhook", hook.orgId, hook.secretSealed);
      if (!secret) throw new Error("The signing secret could not be opened. Rotate this webhook's secret.");
      const own = hook.headerName && hook.headerSealed ? this.secrets.open("webhook-header", hook.orgId, hook.headerSealed) : null;
      if (hook.headerName && !own) throw new Error("The header this webhook signs in with could not be opened. Enter it again.");
      const body = Buffer.from(JSON.stringify(delivery.payload), "utf8");
      const timestamp = Math.floor(Date.now() / 1000);
      const res = await transport({
        url: target.url, address: { address: target.address, family: target.family }, method: "POST", body,
        headers: { ...(own && { [hook.headerName!]: own }), "content-type": "application/json", "user-agent": "CodeChatter-Webhooks/1", "X-CodeChatter-Event": delivery.event,
          "X-CodeChatter-Delivery": delivery.id, "X-CodeChatter-Timestamp": String(timestamp), "X-CodeChatter-Signature": sign(secret, timestamp, body) },
        timeoutMs: Math.max(1, 10_000 - (performance.now() - began)), maxBytes: 64 * 1024,
      });
      statusCode = res.status;
      const said = res.body.subarray(0, 8192).toString("utf8");
      // A receiver that repeats what it was sent mustn't put the key in the log.
      response = (own ? said.replaceAll(own, "[hidden]") : said).slice(0, 2048);
      if (res.status < 200 || res.status >= 300) error = `Receiver returned HTTP ${res.status}.`;
    } catch (failure) { error = (failure instanceof Error ? failure.message : "Delivery failed.").slice(0, 500); }
    return { statusCode, response, error, durationMs: Math.round(performance.now() - began) };
  }

  private async savedTarget(raw: string): Promise<VettedTarget & { privateTestOwner: string | null }> {
    try {
      try { return { ...await this.target(raw, true), privateTestOwner: null }; }
      catch (error) {
        if (error instanceof BlockedTargetError && this.allowPrivate()) {
          return { ...await this.target(raw, false), privateTestOwner: this.workerId };
        }
        throw error;
      }
    } catch (error) {
      if (error instanceof InvalidTargetError || error instanceof BlockedTargetError || error instanceof UnresolvedHostError) {
        throw new BadRequestException(error.message.replaceAll("API Studio", "Webhooks"));
      }
      throw error;
    }
  }

  private allowPrivate(): boolean { return this.env.NODE_ENV !== "production" && this.env.WEBHOOKS_ALLOW_PRIVATE === true; }

  private async deliveryTarget(hook: Hook, timeoutMs = 10_000): Promise<VettedTarget> {
    const ownTest = hook.privateTestOwner === this.workerId && this.allowPrivate();
    if (hook.privateTestOwner && !ownTest) throw new BlockedTargetError("This private test webhook belongs to a different API process.");
    const url = this.handle.vault.readText("webhook-url", hook.orgId, hook.url, null);
    if (!url) throw new InvalidTargetError("The webhook's address could not be opened. Save it again.");
    return this.target(url, !ownTest, timeoutMs);
  }

  private async target(raw: string, strict: boolean, timeoutMs = 10_000): Promise<VettedTarget> {
    const url = parseInternetUrl(raw);
    if (this.env.NODE_ENV === "production" && url.protocol !== "https:") throw new InvalidTargetError("Webhook URLs must use https in production.");
    const resolve: Resolver = (host) => resolveAll(host, timeoutMs);
    if (strict) return vetTarget(raw, resolve);
    // The explicit development-only test switch keeps parsing and DNS pinning.
    const host = url.hostname.replace(/^\[|\]$/g, "");
    const family = isIP(host);
    if (family) return { url, address: host, family: family as 4 | 6 };
    const [first] = await resolve(host).catch(() => { throw new UnresolvedHostError("The webhook host could not be resolved."); });
    if (!first) throw new UnresolvedHostError("The webhook host could not be resolved.");
    return { url, address: first.address, family: first.family === 6 ? 6 : 4 };
  }

  private async payload(entry: Recorded): Promise<WebhookPayload> {
    let actor: WebhookPayload["actor"] = null;
    if (entry.actorId) {
      const [user] = await this.handle.db.select({ id: schema.user.id, name: schema.user.name }).from(schema.user).where(eq(schema.user.id, entry.actorId)).limit(1);
      actor = user ?? null;
    }
    return { id: entry.id ?? randomUUID(), event: entry.action, createdAt: (entry.createdAt ?? new Date()).toISOString(), org: { id: entry.orgId! }, actor,
      target: entry.targetType && entry.targetId ? { type: entry.targetType, id: entry.targetId } : null, data: entry.data ?? {} };
  }

  private async requireAdmin(orgId: string, userId: string): Promise<void> {
    const [member] = await this.handle.db.select({ role: schema.member.role }).from(schema.member)
      .where(and(eq(schema.member.organizationId, orgId), eq(schema.member.userId, userId))).limit(1);
    if (!member || (member.role !== "owner" && member.role !== "admin")) throw new ForbiddenException("Only the organisation's owners and admins can manage its webhooks.");
  }

  private async find(orgId: string, id: string): Promise<Hook> {
    const [row] = await this.handle.db.select().from(schema.webhooks).where(and(eq(schema.webhooks.id, id), eq(schema.webhooks.orgId, orgId))).limit(1);
    if (!row) throw new NotFoundException("That webhook doesn't exist in this organisation.");
    return row;
  }

  private item(row: Hook, lastDelivery: LastDelivery = null): WebhookItem {
    // One that can't be opened is still listed, so it can be given again or deleted.
    const url = this.handle.vault.readText("webhook-url", row.orgId, row.url, "This address can't be read. Save it again.");
    return { id: row.id, orgId: row.orgId, url, events: row.events, active: row.active, description: row.description, format: row.format, headerName: row.headerName,
      createdBy: row.createdBy, createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(), lastDelivery };
  }

  private delivery(row: Delivery): WebhookDelivery {
    return { id: row.id, webhookId: row.webhookId, event: row.event, payload: row.payload, status: row.status,
      attempts: row.attempts, nextAttemptAt: row.nextAttemptAt?.toISOString() ?? null, lastStatusCode: row.lastStatusCode,
      lastError: row.lastError, lastResponse: row.lastResponse, createdAt: row.createdAt.toISOString(), deliveredAt: row.deliveredAt?.toISOString() ?? null,
      attemptLog: row.attemptLog, inFlight: Boolean(row.lockedBy && row.lockedUntil && row.lockedUntil.getTime() > Date.now()) };
  }
}
