/** Signed-in organisation admins manage outgoing endpoints and inspect delivery history here. */
import type { AuthSession } from "@codechatter/auth";
import { WebhookInput, WebhookPatch } from "@codechatter/contracts";
import { Body, Controller, Delete, Get, Header, HttpCode, Param, Patch, Post, Query, Req } from "@nestjs/common";
import type { Request } from "express";
import { z } from "zod";

import { AuditService } from "../audit/audit.service.js";
import { CurrentSession } from "../auth/current-session.decorator.js";
import { ZodPipe } from "../common/zod.pipe.js";
import { WebhooksService } from "./webhooks.service.js";

const OrgId = z.string().trim().min(1).max(128);
const Id = z.uuid();
const DeliveryQuery = z.strictObject({ before: Id.optional() });

/** Null for one saved with a key this server no longer has. */
const hostOf = (url: string) => (URL.canParse(url) ? new URL(url).host : null);

@Controller("orgs/:orgId/webhooks")
export class WebhooksController {
  constructor(
    private readonly webhooks: WebhooksService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @Header("Cache-Control", "private, no-store")
  list(@CurrentSession() session: AuthSession, @Param("orgId", new ZodPipe(OrgId)) orgId: string) {
    return this.webhooks.list(orgId, session.user.id);
  }

  @Post()
  @Header("Cache-Control", "private, no-store")
  async create(@CurrentSession() session: AuthSession, @Param("orgId", new ZodPipe(OrgId)) orgId: string, @Body(new ZodPipe(WebhookInput)) input: WebhookInput, @Req() request: Request) {
    const made = await this.webhooks.create(orgId, session.user.id, input);
    await this.record(session, orgId, { did: "added", to: hostOf(input.url), events: input.events, format: input.format }, request);
    return made;
  }

  @Patch(":id")
  @Header("Cache-Control", "private, no-store")
  async update(@CurrentSession() session: AuthSession, @Param("orgId", new ZodPipe(OrgId)) orgId: string,
    @Param("id", new ZodPipe(Id)) id: string, @Body(new ZodPipe(WebhookPatch)) input: WebhookPatch, @Req() request: Request) {
    const webhook = await this.webhooks.update(orgId, session.user.id, id, input);
    await this.record(session, orgId, { did: "changed", to: hostOf(webhook.url), events: webhook.events, format: webhook.format, active: webhook.active }, request);
    return webhook;
  }

  @Delete(":id")
  @HttpCode(204)
  @Header("Cache-Control", "private, no-store")
  async remove(@CurrentSession() session: AuthSession, @Param("orgId", new ZodPipe(OrgId)) orgId: string, @Param("id", new ZodPipe(Id)) id: string, @Req() request: Request): Promise<void> {
    const { url } = await this.webhooks.remove(orgId, session.user.id, id);
    await this.record(session, orgId, { did: "removed", to: hostOf(url) }, request);
  }

  @Post(":id/rotate-secret")
  @HttpCode(200)
  @Header("Cache-Control", "private, no-store")
  async rotate(@CurrentSession() session: AuthSession, @Param("orgId", new ZodPipe(OrgId)) orgId: string, @Param("id", new ZodPipe(Id)) id: string, @Req() request: Request) {
    const made = await this.webhooks.rotateSecret(orgId, session.user.id, id);
    await this.record(session, orgId, { did: "new secret", webhook: id }, request);
    return made;
  }

  /** Its host only: a webhook's whole address is often a key by itself. */
  private record(session: AuthSession, orgId: string, data: Record<string, unknown>, request: Request): Promise<void> {
    return this.audit.record({ orgId, actorId: session.user.id, action: "org.webhook", targetType: "organization", targetId: orgId, data }, request);
  }

  @Post(":id/test")
  @HttpCode(202)
  @Header("Cache-Control", "private, no-store")
  test(@CurrentSession() session: AuthSession, @Param("orgId", new ZodPipe(OrgId)) orgId: string, @Param("id", new ZodPipe(Id)) id: string) {
    return this.webhooks.test(orgId, session.user.id, id);
  }

  @Get(":id/deliveries")
  @Header("Cache-Control", "private, no-store")
  deliveries(@CurrentSession() session: AuthSession, @Param("orgId", new ZodPipe(OrgId)) orgId: string,
    @Param("id", new ZodPipe(Id)) id: string, @Query(new ZodPipe(DeliveryQuery)) query: z.infer<typeof DeliveryQuery>) {
    return this.webhooks.deliveries(orgId, session.user.id, id, query.before);
  }

  @Post(":id/deliveries/:deliveryId/redeliver")
  @HttpCode(202)
  @Header("Cache-Control", "private, no-store")
  redeliver(@CurrentSession() session: AuthSession, @Param("orgId", new ZodPipe(OrgId)) orgId: string,
    @Param("id", new ZodPipe(Id)) id: string, @Param("deliveryId", new ZodPipe(Id)) deliveryId: string) {
    return this.webhooks.redeliver(orgId, session.user.id, id, deliveryId);
  }
}
