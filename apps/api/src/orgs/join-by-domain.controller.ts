/** Organisations a person can join without an invitation, as their address is at one of its domains (join-by-domain.service.ts). */
import type { AuthSession } from "@codechatter/auth";
import { JoinOrgToken, type JoinableOrg, type JoinedOrg } from "@codechatter/contracts";
import { Body, Controller, ForbiddenException, Get, Header, HttpCode, HttpException, HttpStatus, Inject, Param, Post, Req } from "@nestjs/common";
import type { Request } from "express";
import type { Redis } from "ioredis";
import { z } from "zod";

import { RateLimiter } from "../ai/rate-limit.js";
import { AuditService } from "../audit/audit.service.js";
import { CurrentSession } from "../auth/current-session.decorator.js";
import { ZodPipe } from "../common/zod.pipe.js";
import { VALKEY } from "../infra/tokens.js";
import { JoinByDomainService } from "./join-by-domain.service.js";

const OrgId = z.string().trim().min(1).max(64);

@Controller("joinable-organisation")
export class JoinByDomainController {
  /** Each ask may send an email. */
  private readonly asks: RateLimiter;
  private readonly tries: RateLimiter;

  constructor(
    @Inject(VALKEY) redis: Redis,
    private readonly joining: JoinByDomainService,
    private readonly audit: AuditService,
  ) {
    this.asks = new RateLimiter(redis, { limit: 5, windowSeconds: 3600, prefix: "org:join:ask" });
    this.tries = new RateLimiter(redis, { limit: 20, windowSeconds: 600, prefix: "org:join:try" });
  }

  @Get()
  @Header("Cache-Control", "private, no-store")
  async get(@CurrentSession() session: AuthSession): Promise<{ org: JoinableOrg | null }> {
    return { org: await this.joining.open(session.user.id) };
  }

  /** The link from the email. */
  @Post("confirm")
  @HttpCode(200)
  async confirm(@CurrentSession() session: AuthSession, @Body(new ZodPipe(JoinOrgToken)) { token }: JoinOrgToken, @Req() request: Request): Promise<{ org: JoinableOrg }> {
    await this.allow(this.tries, session);
    const org = await this.joining.confirm(session.user.id, token);
    await this.joined(session, org.id, org.domain, request);
    return { org };
  }

  @Post(":orgId")
  @HttpCode(200)
  async ask(@CurrentSession() session: AuthSession, @Param("orgId", new ZodPipe(OrgId)) orgId: string, @Req() request: Request): Promise<JoinedOrg> {
    await this.allow(this.asks, session);
    const asked = await this.joining.ask(session.user.id, orgId);
    // The same whether it's there and closed to them, or not there at all.
    if (!asked) throw new ForbiddenException("You need an invitation to join that organisation.");
    const { domain, ...answer } = asked;
    if (answer.joined) await this.joined(session, orgId, domain, request);
    return answer;
  }

  private joined(session: AuthSession, orgId: string, domain: string, request: Request): Promise<void> {
    return this.audit.record({ orgId, actorId: session.user.id, action: "org.member.join", targetType: "user", targetId: session.user.id, data: { domain } }, request);
  }

  private async allow(limiter: RateLimiter, session: AuthSession): Promise<void> {
    // Someone looking into another person's account doesn't join things for them.
    if (session.session.impersonatedBy) throw new ForbiddenException("You're looking at someone else's account.");
    const limit = await limiter.hit(session.user.id);
    if (!limit.allowed) throw new HttpException(`That's a lot of tries. Try again in ${Math.ceil(limit.retryAfterSeconds / 60)} minutes.`, HttpStatus.TOO_MANY_REQUESTS);
  }
}
