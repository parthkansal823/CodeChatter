/**
 * What stands between a token someone made (Settings, Agents) and their rooms, whichever way it comes in: MCP (mcp.controller.ts) or the
 * REST API (public-api.controller.ts). Each request is checked afresh against the token and against what its person may do in the room now.
 */
import { AI_OFF_BY_POLICY, agentMay, can, type RoomAction, type RoomRole } from "@codechatter/contracts";
import { HttpException, Inject, Injectable } from "@nestjs/common";
import type { Request } from "express";
import type { Redis } from "ioredis";

import { RateLimiter } from "../ai/rate-limit.js";
import { AuditService } from "../audit/audit.service.js";
import type { Env } from "../config/env.js";
import { ENV, VALKEY } from "../infra/tokens.js";
import { RoomsService } from "../rooms/rooms.service.js";
import { AGENT_TOOLS, type AgentToolName } from "./agent-tools.js";
import { AgentsService, type Agent } from "./agents.service.js";

/** What the person has to be allowed in the room, besides what the token allows. */
const NEEDS: Record<Exclude<AgentToolName, "list_rooms">, RoomAction[]> = {
  list_files: ["room.view"],
  read_file: ["room.view"],
  search_files: ["room.view"],
  read_chat: ["room.view"],
  write_file: ["files.edit"],
  edit_file: ["files.edit"],
  delete_file: ["files.edit"],
  send_chat: ["room.chat"],
  // A command can change files, as a terminal can.
  run_command: ["terminal.open", "files.edit"],
};
export type RoomTool = keyof typeof NEEDS;

@Injectable()
export class AgentDoor {
  private readonly limiter: RateLimiter;
  /** Requests a minute for each token. */
  readonly perMinute: number;

  constructor(
    private readonly agents: AgentsService,
    private readonly roomsService: RoomsService,
    private readonly audit: AuditService,
    @Inject(VALKEY) redis: Redis,
    @Inject(ENV) env: Env,
  ) {
    this.perMinute = env.AGENT_RATE_LIMIT;
    this.limiter = new RateLimiter(redis, { limit: this.perMinute, windowSeconds: 60, prefix: "agents:rate" });
  }

  /** Whose token this request has, if it's still good. */
  agent(request: Request): Promise<Agent | null> {
    return this.agents.authenticate(/^Bearer +(\S+)$/i.exec(request.headers.authorization ?? "")?.[1] ?? "");
  }

  /** Counts a request. How many seconds to wait first if that's too many, or null. */
  async wait(agent: Agent): Promise<number | null> {
    const { allowed, retryAfterSeconds } = await this.limiter.hit(agent.id);
    return allowed ? null : retryAfterSeconds;
  }

  /** A room this agent may work in: on its token, its person a member with the rights, and nothing an interview or the organisation keeps from AI. */
  async enter(agent: Agent, roomId: string, tool: RoomTool) {
    if (agent.rooms && !agent.rooms.includes(roomId)) throw new HttpException("This token isn't for that room.", 403);
    const found = await this.roomsService.roleIn(roomId, agent.user.id);
    if (!found.role) throw new HttpException(`${agent.user.name} isn't in that room.`, 403);
    if (found.room.kind === "interview") throw new HttpException("Agents can't work in interview rooms.", 403);
    if (!found.policy.ai) throw new HttpException(AI_OFF_BY_POLICY, 403);
    for (const action of NEEDS[tool]) await this.roomsService.require(roomId, agent.user.id, action);
    this.roomsService.opened([roomId]);
    return found;
  }

  /** Every room it may work in. */
  async rooms(agent: Agent) {
    return (await this.roomsService.list(agent.user.id)).filter((room) => room.kind === "workspace" && room.policy.ai && (!agent.rooms || agent.rooms.includes(room.id)));
  }

  /** What it may do in a room where its person has this role. */
  may(agent: Agent, role: RoomRole): ("read" | "edit" | "chat" | "run")[] {
    const may = (tool: RoomTool) => agentMay(agent.access, AGENT_TOOLS[tool].access) && NEEDS[tool].every((action) => can(role, action));
    return ["read", ...(may("write_file") ? (["edit"] as const) : []), ...(may("send_chat") ? (["chat"] as const) : []), ...(may("run_command") ? (["run"] as const) : [])];
  }

  /** In the audit log. What a command was isn't written down: it can have a secret in it. */
  async record(agent: Agent, room: { id: string; orgId: string | null }, data: { tool: string; path?: string; files?: number }, request: Request): Promise<void> {
    await this.audit.record({ orgId: room.orgId, actorId: agent.user.id, action: "agent.change", targetType: "room", targetId: room.id, data: { agent: agent.name, ...data } }, request);
  }
}
