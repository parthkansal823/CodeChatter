/**
 * Where the runner says how long rooms' sandboxes were up (apps/runner/src/sandbox-hours.ts), for the Usage page, and asks whether one may
 * start, as an organisation can limit its hours a month. Only the runner's own token opens it.
 */
import { verifyServiceToken } from "@codechatter/auth/service-token";
import { RoomCode, SandboxHoursReport, type SandboxStartAnswer } from "@codechatter/contracts";
import { BadRequestException, Body, Controller, Get, HttpCode, Inject, Param, Post, Req, UnauthorizedException } from "@nestjs/common";
import type { Request } from "express";
import type { Redis } from "ioredis";

import { Public } from "../auth/public.decorator.js";
import { ZodPipe } from "../common/zod.pipe.js";
import type { Env } from "../config/env.js";
import { ENV, VALKEY } from "../infra/tokens.js";
import { OrgPoliciesService } from "./org-policies.service.js";
import { OrgUsageService } from "./org-usage.service.js";

@Public()
@Controller("internal/usage")
export class UsageReportsController {
  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(VALKEY) private readonly redis: Redis,
    private readonly usage: OrgUsageService,
    private readonly policies: OrgPoliciesService,
  ) {}

  /** Before a stopped sandbox starts. A room we don't know isn't refused: the runner only has rooms we sent it. */
  @Get("sandboxes/:room")
  async mayStart(@Req() req: Request, @Param("room", new ZodPipe(RoomCode)) room: string): Promise<SandboxStartAnswer> {
    this.onlyRunner(req);
    return { refusal: await this.policies.sandboxRefusal(room) };
  }

  @Post("sandboxes")
  @HttpCode(204)
  async sandboxes(@Req() req: Request, @Body() body: unknown): Promise<void> {
    this.onlyRunner(req);
    const report = SandboxHoursReport.safeParse(body);
    if (!report.success) throw new BadRequestException("That isn't a report of sandbox hours.");
    // Sent again because our answer got lost: counted already.
    const key = `usage:sandboxes:${report.data.id}`;
    if ((await this.redis.set(key, "1", "EX", 7 * 86_400, "NX")) === null) return;
    try {
      await this.usage.addSandboxes(report.data);
    } catch (error) {
      await this.redis.del(key).catch(() => {});
      throw error;
    }
  }

  /** A room's own token (what its sandbox asks for, through the runner) says the room; this one is the runner's. */
  private onlyRunner(req: Request): void {
    const claims = verifyServiceToken(this.env.SERVICE_SECRET, req.headers.authorization?.replace(/^Bearer /, ""), "api");
    if (claims?.sub !== "runner") throw new UnauthorizedException("This address is only for CodeChatter's own services.");
  }
}
