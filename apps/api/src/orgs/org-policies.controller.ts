/** Let an organisation's owners and admins read and change its rules, and put a change into effect on what's already open. */
import type { AuthSession } from "@codechatter/auth";
import { OrgPolicy, OrgUsageQuery, type OrgPolicyView, type OrgUsage } from "@codechatter/contracts";
import { orgPersonFacts, schema, type DbHandle } from "@codechatter/db";
import { Body, ConflictException, Controller, ForbiddenException, Get, Header, Inject, Logger, NotFoundException, Param, Put, Query, Req } from "@nestjs/common";
import { and, eq } from "drizzle-orm";
import type { Request } from "express";
import { z } from "zod";

import { AuditService } from "../audit/audit.service.js";
import { CurrentSession } from "../auth/current-session.decorator.js";
import { internetOf } from "../automations/connections-vault.js";
import { ZodPipe } from "../common/zod.pipe.js";
import { DB } from "../infra/tokens.js";
import { RoomsService } from "../rooms/rooms.service.js";
import { RunnerClient } from "../runner/runner.client.js";
import { OrgPoliciesService } from "./org-policies.service.js";
import { OrgUsageService } from "./org-usage.service.js";

const OrgId = z.string().trim().min(1).max(64);

@Controller("orgs/:orgId")
export class OrgPoliciesController {
  private readonly logger = new Logger(OrgPoliciesController.name);

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly policies: OrgPoliciesService,
    private readonly rooms: RoomsService,
    private readonly runner: RunnerClient,
    private readonly audit: AuditService,
    private readonly usage: OrgUsageService,
  ) {}

  /** What its rooms have used, beside its AI budget. */
  @Get("usage")
  @Header("Cache-Control", "private, no-store")
  async used(@CurrentSession() session: AuthSession, @Param("orgId", new ZodPipe(OrgId)) orgId: string, @Query(new ZodPipe(OrgUsageQuery)) query: OrgUsageQuery): Promise<OrgUsage> {
    await this.requireAdmin(orgId, session.user.id, "see what it uses");
    return this.usage.read(orgId, query.days, (await this.policies.of(orgId)).aiMonthlyTokens);
  }

  @Get("policy")
  @Header("Cache-Control", "private, no-store")
  async get(@CurrentSession() session: AuthSession, @Param("orgId", new ZodPipe(OrgId)) orgId: string): Promise<OrgPolicyView> {
    await this.requireAdmin(orgId, session.user.id);
    return this.policies.view(orgId);
  }

  @Put("policy")
  async save(
    @CurrentSession() session: AuthSession,
    @Param("orgId", new ZodPipe(OrgId)) orgId: string,
    @Body(new ZodPipe(OrgPolicy)) input: OrgPolicy,
    @Req() request: Request,
  ): Promise<OrgPolicyView> {
    await this.requireAdmin(orgId, session.user.id);
    const before = await this.policies.of(orgId);
    if (input.requireTwoFactor && !before.requireTwoFactor && !(await orgPersonFacts(this.handle.db, orgId, session.user.id)).twoFactor) {
      throw new ConflictException("Turn on two-factor sign-in for your own account first, or this would lock you out of your rooms.");
    }
    const changed = (Object.keys(input) as Array<keyof OrgPolicy>).filter((key) => input[key] !== before[key]);
    if (changed.length > 0) {
      await this.policies.save(orgId, session.user.id, input);
      await this.audit.record({ orgId, actorId: session.user.id, action: "org.policy", targetType: "organization", targetId: orgId, data: Object.fromEntries(changed.map((key) => [key, input[key]])) }, request);
      await this.apply(orgId, session.user, before, input);
    }
    return this.policies.view(orgId);
  }

  /** What's already open was allowed under the old rules: it's asked about again, and what's no longer allowed closes. */
  private async apply(orgId: string, user: AuthSession["user"], before: OrgPolicy, now: OrgPolicy): Promise<void> {
    const stricter = (now.requireTwoFactor && !before.requireTwoFactor) || (before.guests && !now.guests) || (before.publicRooms && !now.publicRooms);
    const offline = before.internet && !now.internet;
    if (!stricter && !offline) return;
    const rooms = await this.policies.rooms(orgId);
    if (stricter) await Promise.all(rooms.map((room) => this.rooms.accessChanged(room.id)));
    if (!offline) return;
    // A few at a time. A runner that's away has no installs running, and the next run asks again.
    const waiting = [...rooms];
    const failed: string[] = [];
    await Promise.all(Array.from({ length: 5 }, async () => {
      for (let room = waiting.pop(); room; room = waiting.pop()) {
        const { id, settings } = room;
        const internet = internetOf(settings);
        await this.runner.stopInstalls(id, user).catch(() => failed.push(id));
        if (internet.services.length > 0 || internet.hosts.length > 0) await this.runner.internet(id, [], user).catch(() => failed.push(id));
      }
    }));
    if (failed.length > 0) this.logger.warn(`the internet didn't close at once for ${failed.length} of ${orgId}'s rooms: the runner didn't answer`);
  }

  private async requireAdmin(orgId: string, userId: string, to = "see and change its policies"): Promise<void> {
    const [org] = await this.handle.db.select({ id: schema.organization.id }).from(schema.organization).where(eq(schema.organization.id, orgId)).limit(1);
    if (!org) throw new NotFoundException("That organisation doesn't exist.");
    const [membership] = await this.handle.db.select({ role: schema.member.role }).from(schema.member).where(and(eq(schema.member.organizationId, orgId), eq(schema.member.userId, userId))).limit(1);
    if (membership?.role !== "owner" && membership?.role !== "admin") throw new ForbiddenException(`Only the organisation's owners and admins can ${to}.`);
  }
}
