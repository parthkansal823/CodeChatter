/** Single sign-on: an organisation's settings, for its owners; whose sign-in an address uses, for the sign-in page; and what your own account is connected to. */
import { domainOf, ssoForDomain, ssoOrgId, ssoProviderId, type AuthSession } from "@codechatter/auth";
import { OrgSsoDomainInput, OrgSsoInput, OrgSsoRules, readDomain, SsoDomain, type MySso, type OrgSsoView, type SsoFor } from "@codechatter/contracts";
import { schema, ssoHolds, type DbHandle } from "@codechatter/db";
import { Body, ConflictException, Controller, Delete, ForbiddenException, Get, Header, HttpCode, HttpException, HttpStatus, Inject, NotFoundException, Param, Post, Put, Query, Req } from "@nestjs/common";
import { and, eq, inArray } from "drizzle-orm";
import type { Request } from "express";
import type { Redis } from "ioredis";
import { z } from "zod";

import { RateLimiter } from "../ai/rate-limit.js";
import { AuditService } from "../audit/audit.service.js";
import { CurrentSession } from "../auth/current-session.decorator.js";
import { Public } from "../auth/public.decorator.js";
import { ZodPipe } from "../common/zod.pipe.js";
import { DB, VALKEY } from "../infra/tokens.js";
import { OrgSsoService } from "./org-sso.service.js";

const OrgId = z.string().trim().min(1).max(64);
const { account, member, organization, orgSso } = schema;

@Controller("sso")
export class SsoController {
  /** Enough for anyone signing in, too few to go through a list of companies. */
  private readonly lookups: RateLimiter;

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(VALKEY) redis: Redis,
  ) {
    this.lookups = new RateLimiter(redis, { limit: 30, windowSeconds: 60, prefix: "sso:for" });
  }

  /** Says only what the sign-in page shows: the company's name for it. Takes a domain, so no one's address is asked about. */
  @Public()
  @Get("for")
  @Header("Cache-Control", "private, no-store")
  async forDomain(@Query("domain") raw: unknown, @Req() request: Request): Promise<SsoFor> {
    const limit = await this.lookups.hit(request.ip ?? "unknown");
    if (!limit.allowed) throw new HttpException(`Too many tries. Try again in ${limit.retryAfterSeconds} seconds.`, HttpStatus.TOO_MANY_REQUESTS);
    const found = typeof raw === "string" && raw.length <= 300 ? await ssoForDomain(this.handle.db, readDomain(raw)) : null;
    return { sso: found && { providerId: ssoProviderId(found.orgId), name: found.name, required: found.required } };
  }

  @Get("mine")
  @Header("Cache-Control", "private, no-store")
  async mine(@CurrentSession() session: AuthSession): Promise<MySso> {
    const { db } = this.handle;
    const [accounts, holds, near] = await Promise.all([
      db.select({ providerId: account.providerId }).from(account).where(eq(account.userId, session.user.id)),
      ssoHolds(db, session.user.id),
      ssoForDomain(db, domainOf(session.user.email)),
    ]);
    const ids = accounts.flatMap((one) => ssoOrgId(one.providerId) ?? []);
    const names = ids.length ? await db.select({ orgId: orgSso.orgId, name: orgSso.name }).from(orgSso).where(inArray(orgSso.orgId, ids)) : [];
    const connected = names.map((one) => ({ providerId: ssoProviderId(one.orgId), name: one.name, required: holds.some((hold) => hold.orgId === one.orgId) }));
    const available = near && !connected.some((one) => one.providerId === ssoProviderId(near.orgId)) ? { providerId: ssoProviderId(near.orgId), name: near.name } : null;
    return { connected, available };
  }
}

@Controller("orgs/:orgId/sso")
export class OrgSsoController {
  /** Saving asks an outside address and checking asks DNS: enough to put a mistake right, too few to probe with. */
  private readonly tries: RateLimiter;

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(VALKEY) redis: Redis,
    private readonly sso: OrgSsoService,
    private readonly audit: AuditService,
  ) {
    this.tries = new RateLimiter(redis, { limit: 30, windowSeconds: 600, prefix: "sso:tries" });
  }

  @Get()
  @Header("Cache-Control", "private, no-store")
  async get(@CurrentSession() session: AuthSession, @Param("orgId", new ZodPipe(OrgId)) orgId: string): Promise<OrgSsoView> {
    await this.requireOwner(orgId, session.user.id);
    return this.sso.view(orgId);
  }

  @Put()
  async save(@CurrentSession() session: AuthSession, @Param("orgId", new ZodPipe(OrgId)) orgId: string, @Body(new ZodPipe(OrgSsoInput)) input: OrgSsoInput, @Req() request: Request): Promise<OrgSsoView> {
    await this.requireOwner(orgId, session.user.id);
    await this.tried(session.user.id);
    await this.sso.save(orgId, session.user.id, input);
    const { clientSecret, ...said } = input;
    await this.record(session, orgId, { ...said, newSecret: clientSecret !== undefined }, request);
    return this.sso.view(orgId);
  }

  @Delete()
  async disconnect(@CurrentSession() session: AuthSession, @Param("orgId", new ZodPipe(OrgId)) orgId: string, @Req() request: Request): Promise<OrgSsoView> {
    await this.requireOwner(orgId, session.user.id);
    if (session.session.ssoProviderId === ssoProviderId(orgId)) throw new ConflictException("You're signed in through it now, and this would sign you out. Sign in another way first, such as with a password, then disconnect it.");
    if (await this.sso.disconnect(orgId)) await this.record(session, orgId, { issuer: null }, request);
    return this.sso.view(orgId);
  }

  @Put("rules")
  async rules(@CurrentSession() session: AuthSession, @Param("orgId", new ZodPipe(OrgId)) orgId: string, @Body(new ZodPipe(OrgSsoRules)) input: OrgSsoRules, @Req() request: Request): Promise<OrgSsoView> {
    await this.requireOwner(orgId, session.user.id);
    const { changed, signedOut } = await this.sso.setRules(orgId, input);
    if (changed) await this.record(session, orgId, { ...input, signedOut }, request);
    return this.sso.view(orgId);
  }

  @Post("domains")
  @HttpCode(200)
  async addDomain(@CurrentSession() session: AuthSession, @Param("orgId", new ZodPipe(OrgId)) orgId: string, @Body(new ZodPipe(OrgSsoDomainInput)) input: OrgSsoDomainInput, @Req() request: Request): Promise<OrgSsoView> {
    await this.requireOwner(orgId, session.user.id);
    if (await this.sso.addDomain(orgId, input.domain)) await this.record(session, orgId, { domainAdded: input.domain }, request);
    return this.sso.view(orgId);
  }

  @Post("domains/:domain/check")
  @HttpCode(200)
  async checkDomain(@CurrentSession() session: AuthSession, @Param("orgId", new ZodPipe(OrgId)) orgId: string, @Param("domain", new ZodPipe(SsoDomain)) domain: string, @Req() request: Request): Promise<OrgSsoView> {
    await this.requireOwner(orgId, session.user.id);
    await this.tried(session.user.id);
    const { proved, from } = await this.sso.checkDomain(orgId, domain);
    if (proved) await this.record(session, orgId, { domainProved: domain }, request);
    // The other organisation's owners see in their log why its people can't come in any more. Not who has it now.
    if (from) await this.audit.record({ orgId: from, actorId: null, action: "org.sso", targetType: "organization", targetId: from, data: { domainLost: domain } });
    return this.sso.view(orgId);
  }

  @Delete("domains/:domain")
  async removeDomain(@CurrentSession() session: AuthSession, @Param("orgId", new ZodPipe(OrgId)) orgId: string, @Param("domain", new ZodPipe(SsoDomain)) domain: string, @Req() request: Request): Promise<OrgSsoView> {
    await this.requireOwner(orgId, session.user.id);
    if (await this.sso.removeDomain(orgId, domain)) await this.record(session, orgId, { domainRemoved: domain }, request);
    return this.sso.view(orgId);
  }

  private record(session: AuthSession, orgId: string, data: Record<string, unknown>, request: Request): Promise<void> {
    return this.audit.record({ orgId, actorId: session.user.id, action: "org.sso", targetType: "organization", targetId: orgId, data }, request);
  }

  private async tried(userId: string): Promise<void> {
    const limit = await this.tries.hit(userId);
    if (!limit.allowed) throw new HttpException(`That's a lot of tries. Try again in ${limit.retryAfterSeconds} seconds.`, HttpStatus.TOO_MANY_REQUESTS);
  }

  private async requireOwner(orgId: string, userId: string): Promise<void> {
    const { db } = this.handle;
    const [org] = await db.select({ slug: organization.slug }).from(organization).where(eq(organization.id, orgId)).limit(1);
    if (!org) throw new NotFoundException("That organisation doesn't exist.");
    const [membership] = await db.select({ role: member.role }).from(member).where(and(eq(member.organizationId, orgId), eq(member.userId, userId))).limit(1);
    // Whoever sets this up decides who can open its members' accounts, so it's for owners.
    if (!membership?.role.split(",").includes("owner")) throw new ForbiddenException("Only the organisation's owners can see and change its single sign-on.");
    if (org.slug.startsWith("u-")) throw new ForbiddenException("A personal workspace is just for its owner. Create an organisation to use single sign-on.");
  }
}
