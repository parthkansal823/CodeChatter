/** Settings, Single sign-on: connecting the organisation's company directory. For its owners. */
import type { AuthSession } from "@codechatter/auth";
import { OrgScimAdmins, type OrgScimToken, type OrgScimView } from "@codechatter/contracts";
import type { DbHandle } from "@codechatter/db";
import { Body, Controller, Delete, Get, Header, HttpCode, Inject, Param, Post, Put, Req } from "@nestjs/common";
import type { Request } from "express";
import { z } from "zod";

import { AuditService } from "../audit/audit.service.js";
import { CurrentSession } from "../auth/current-session.decorator.js";
import { ZodPipe } from "../common/zod.pipe.js";
import { DB } from "../infra/tokens.js";
import { requireOwner } from "../sso/require-owner.js";
import { DirectoryService } from "./directory.service.js";
import { OrgScimService } from "./org-scim.service.js";

const OrgId = z.string().trim().min(1).max(64);

@Controller("orgs/:orgId/scim")
export class OrgScimController {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly scim: OrgScimService,
    private readonly directory: DirectoryService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @Header("Cache-Control", "private, no-store")
  async get(@CurrentSession() session: AuthSession, @Param("orgId", new ZodPipe(OrgId)) orgId: string): Promise<OrgScimView> {
    await requireOwner(this.handle.db, orgId, session.user.id);
    return this.scim.view(orgId);
  }

  /** The only answer that has the token. */
  @Post("token")
  @HttpCode(200)
  @Header("Cache-Control", "private, no-store")
  async token(@CurrentSession() session: AuthSession, @Param("orgId", new ZodPipe(OrgId)) orgId: string, @Req() request: Request): Promise<OrgScimToken> {
    await requireOwner(this.handle.db, orgId, session.user.id);
    const { token, replaced } = await this.scim.makeToken(orgId, session.user.id);
    await this.record(session, orgId, replaced ? { tokenReplaced: true } : { connected: true }, request);
    return { token, view: await this.scim.view(orgId) };
  }

  @Put("admins")
  async admins(@CurrentSession() session: AuthSession, @Param("orgId", new ZodPipe(OrgId)) orgId: string, @Body(new ZodPipe(OrgScimAdmins)) input: OrgScimAdmins, @Req() request: Request): Promise<OrgScimView> {
    await requireOwner(this.handle.db, orgId, session.user.id);
    const { name, changes } = await this.scim.setAdmins(orgId, input.groupId);
    await this.record(session, orgId, { adminsGroup: name }, request);
    for (const change of changes) await this.directory.changed(change);
    return this.scim.view(orgId);
  }

  @Delete()
  async disconnect(@CurrentSession() session: AuthSession, @Param("orgId", new ZodPipe(OrgId)) orgId: string, @Req() request: Request): Promise<OrgScimView> {
    await requireOwner(this.handle.db, orgId, session.user.id);
    if (await this.scim.disconnect(orgId)) await this.record(session, orgId, { connected: false }, request);
    return this.scim.view(orgId);
  }

  private record(session: AuthSession, orgId: string, data: Record<string, unknown>, request: Request): Promise<void> {
    return this.audit.record({ orgId, actorId: session.user.id, action: "org.scim", targetType: "organization", targetId: orgId, data }, request);
  }
}
