/** A person's own agents, on their settings page: connected with a token that's shown once. */
import type { AuthSession } from "@codechatter/auth";
import { CreateAgentToken, type AgentTokenView, type CreatedAgentToken } from "@codechatter/contracts";
import { Body, Controller, Delete, Get, Header, HttpCode, Param, Post, Req } from "@nestjs/common";
import type { Request } from "express";
import { z } from "zod";

import { CurrentSession } from "../auth/current-session.decorator.js";
import { ZodPipe } from "../common/zod.pipe.js";
import { AccountEventsService } from "../security/account-events.service.js";
import { AgentsService } from "./agents.service.js";

@Controller("me/agents")
export class AgentsController {
  constructor(
    private readonly agents: AgentsService,
    private readonly accounts: AccountEventsService,
  ) {}

  @Get()
  @Header("Cache-Control", "private, no-store")
  list(@CurrentSession() session: AuthSession): Promise<AgentTokenView[]> {
    return this.agents.list(session.user.id);
  }

  @Post()
  @Header("Cache-Control", "private, no-store")
  async create(@CurrentSession() session: AuthSession, @Body(new ZodPipe(CreateAgentToken)) input: CreateAgentToken, @Req() request: Request): Promise<CreatedAgentToken> {
    const made = await this.agents.create(session.user, input);
    const { id, name, access, rooms, expiresAt } = made.agent;
    await this.accounts.everywhere(session.user.id, { actorId: session.user.id, action: "agent.connect", targetType: "agent", targetId: id, data: { name, access, rooms, expiresAt } }, request);
    return made;
  }

  @Delete(":id")
  @HttpCode(204)
  async revoke(@CurrentSession() session: AuthSession, @Param("id", new ZodPipe(z.uuid())) id: string, @Req() request: Request): Promise<void> {
    const { name } = await this.agents.revoke(session.user.id, id);
    await this.accounts.everywhere(session.user.id, { actorId: session.user.id, action: "agent.disconnect", targetType: "agent", targetId: id, data: { name } }, request);
  }
}
