/** An organisation's own AI account: seen, tried, saved and forgotten by its owners and admins. The key is never in an answer, or in the audit log. */
import type { AuthSession } from "@codechatter/auth";
import { OrgAiInput, type OrgAiTest, type OrgAiView } from "@codechatter/contracts";
import { schema, type DbHandle } from "@codechatter/db";
import { Body, Controller, Delete, ForbiddenException, Get, Header, HttpCode, HttpException, HttpStatus, Inject, NotFoundException, Param, Post, Put, Req } from "@nestjs/common";
import { and, eq } from "drizzle-orm";
import type { Request } from "express";
import type { Redis } from "ioredis";
import { z } from "zod";

import { AuditService } from "../audit/audit.service.js";
import { CurrentSession } from "../auth/current-session.decorator.js";
import { ZodPipe } from "../common/zod.pipe.js";
import { DB, VALKEY } from "../infra/tokens.js";
import { OrgAiService } from "./org-ai.service.js";
import { RateLimiter } from "./rate-limit.js";

const OrgId = z.string().trim().min(1).max(64);

@Controller("orgs/:orgId/ai")
export class OrgAiController {
  /** A test calls an outside address: enough to put a mistake right, too few to probe with. */
  private readonly tests: RateLimiter;

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(VALKEY) redis: Redis,
    private readonly orgAi: OrgAiService,
    private readonly audit: AuditService,
  ) {
    this.tests = new RateLimiter(redis, { limit: 20, windowSeconds: 600, prefix: "ai:org-test" });
  }

  @Get()
  @Header("Cache-Control", "private, no-store")
  async get(@CurrentSession() session: AuthSession, @Param("orgId", new ZodPipe(OrgId)) orgId: string): Promise<OrgAiView> {
    await this.requireAdmin(orgId, session.user.id);
    return this.orgAi.view(orgId);
  }

  @Put()
  async save(@CurrentSession() session: AuthSession, @Param("orgId", new ZodPipe(OrgId)) orgId: string, @Body(new ZodPipe(OrgAiInput)) input: OrgAiInput, @Req() request: Request): Promise<OrgAiView> {
    await this.requireAdmin(orgId, session.user.id);
    await this.orgAi.save(orgId, session.user.id, input);
    const { key, ...said } = input;
    await this.audit.record({ orgId, actorId: session.user.id, action: "org.ai", targetType: "organization", targetId: orgId, data: { ...said, newKey: key !== undefined } }, request);
    return this.orgAi.view(orgId);
  }

  @Delete()
  async remove(@CurrentSession() session: AuthSession, @Param("orgId", new ZodPipe(OrgId)) orgId: string, @Req() request: Request): Promise<OrgAiView> {
    await this.requireAdmin(orgId, session.user.id);
    if (await this.orgAi.remove(orgId)) await this.audit.record({ orgId, actorId: session.user.id, action: "org.ai", targetType: "organization", targetId: orgId, data: { provider: null } }, request);
    return this.orgAi.view(orgId);
  }

  @Post("test")
  @HttpCode(200)
  async test(@CurrentSession() session: AuthSession, @Param("orgId", new ZodPipe(OrgId)) orgId: string, @Body(new ZodPipe(OrgAiInput)) input: OrgAiInput): Promise<OrgAiTest> {
    await this.requireAdmin(orgId, session.user.id);
    const limit = await this.tests.hit(session.user.id);
    if (!limit.allowed) throw new HttpException(`That's a lot of tests. Try again in ${limit.retryAfterSeconds} seconds.`, HttpStatus.TOO_MANY_REQUESTS);
    return this.orgAi.test(orgId, input);
  }

  private async requireAdmin(orgId: string, userId: string): Promise<void> {
    const [org] = await this.handle.db.select({ id: schema.organization.id }).from(schema.organization).where(eq(schema.organization.id, orgId)).limit(1);
    if (!org) throw new NotFoundException("That organisation doesn't exist.");
    const [membership] = await this.handle.db.select({ role: schema.member.role }).from(schema.member).where(and(eq(schema.member.organizationId, orgId), eq(schema.member.userId, userId))).limit(1);
    if (membership?.role !== "owner" && membership?.role !== "admin") throw new ForbiddenException("Only the organisation's owners and admins can see and change its AI account.");
  }
}
