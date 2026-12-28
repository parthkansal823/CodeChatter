/** An organisation's security events, for its owners and admins: what nobody has looked at yet, and how it's set up. */
import type { AuthSession } from "@codechatter/auth";
import { HandleSecurityEvents, SECURITY_HANDLED, SECURITY_REOPENED, SecurityEventsQuery, type SecurityEventsPage, type SecurityOverview } from "@codechatter/contracts";
import { schema, type DbHandle } from "@codechatter/db";
import { Body, Controller, ForbiddenException, Get, Header, HttpCode, Inject, NotFoundException, Param, Post, Query, Req } from "@nestjs/common";
import { and, eq } from "drizzle-orm";
import type { Request } from "express";
import { z } from "zod";

import { AuditService } from "../audit/audit.service.js";
import { CurrentSession } from "../auth/current-session.decorator.js";
import { ZodPipe } from "../common/zod.pipe.js";
import { DB } from "../infra/tokens.js";
import { OrgPoliciesService } from "../orgs/org-policies.service.js";
import { SecurityService } from "./security.service.js";

const OrgId = z.string().trim().min(1).max(64);

@Controller("orgs/:orgId/security")
export class SecurityController {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly security: SecurityService,
    private readonly policies: OrgPoliciesService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @Header("Cache-Control", "private, no-store")
  async overview(@CurrentSession() session: AuthSession, @Param("orgId", new ZodPipe(OrgId)) orgId: string): Promise<SecurityOverview> {
    await this.requireAdmin(orgId, session.user.id);
    return this.security.overview(orgId, await this.policies.view(orgId));
  }

  @Get("events")
  @Header("Cache-Control", "private, no-store")
  async events(@CurrentSession() session: AuthSession, @Param("orgId", new ZodPipe(OrgId)) orgId: string, @Query(new ZodPipe(SecurityEventsQuery)) query: SecurityEventsQuery): Promise<SecurityEventsPage> {
    await this.requireAdmin(orgId, session.user.id);
    return this.security.events(orgId, query);
  }

  /** Someone has looked at these, or wants them back on the list. */
  @Post("handled")
  @HttpCode(200)
  @Header("Cache-Control", "private, no-store")
  async handled(@CurrentSession() session: AuthSession, @Param("orgId", new ZodPipe(OrgId)) orgId: string, @Body(new ZodPipe(HandleSecurityEvents)) input: HandleSecurityEvents, @Req() request: Request): Promise<{ changed: string[] }> {
    await this.requireAdmin(orgId, session.user.id);
    const changed = await this.security.setHandled(orgId, session.user.id, input);
    if (changed.length) {
      const data = { count: changed.length, ...(input.note && !input.open && { note: input.note }), events: changed };
      await this.audit.record({ orgId, actorId: session.user.id, action: input.open ? SECURITY_REOPENED : SECURITY_HANDLED, targetType: "organization", targetId: orgId, data }, request);
    }
    return { changed };
  }

  private async requireAdmin(orgId: string, userId: string): Promise<void> {
    const { member, organization } = schema;
    const [org] = await this.handle.db.select({ slug: organization.slug, role: member.role }).from(organization)
      .leftJoin(member, and(eq(member.organizationId, organization.id), eq(member.userId, userId))).where(eq(organization.id, orgId)).limit(1);
    if (!org) throw new NotFoundException("That organisation doesn't exist.");
    if (org.role !== "owner" && org.role !== "admin") throw new ForbiddenException("Only the organisation's owners and admins can see its security events.");
    if (org.slug.startsWith("u-")) throw new ForbiddenException("A personal workspace has no security page. Create an organisation to have one.");
  }
}
