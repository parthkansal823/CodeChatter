/** Where the runner says how long rooms' sandboxes were up (apps/runner/src/sandbox-hours.ts), for the Usage page. Only the runner's own token opens it. */
import { verifyServiceToken } from "@codechatter/auth/service-token";
import { SandboxHoursReport } from "@codechatter/contracts";
import { BadRequestException, Body, Controller, HttpCode, Inject, Post, Req, UnauthorizedException } from "@nestjs/common";
import type { Request } from "express";
import type { Redis } from "ioredis";

import { Public } from "../auth/public.decorator.js";
import type { Env } from "../config/env.js";
import { ENV, VALKEY } from "../infra/tokens.js";
import { OrgUsageService } from "./org-usage.service.js";

@Public()
@Controller("internal/usage")
export class UsageReportsController {
  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(VALKEY) private readonly redis: Redis,
    private readonly usage: OrgUsageService,
  ) {}

  @Post("sandboxes")
  @HttpCode(204)
  async sandboxes(@Req() req: Request, @Body() body: unknown): Promise<void> {
    const claims = verifyServiceToken(this.env.SERVICE_SECRET, req.headers.authorization?.replace(/^Bearer /, ""), "api");
    // A room's own token (what its sandbox asks for, through the runner) says the room; this one is the runner's.
    if (claims?.sub !== "runner") throw new UnauthorizedException("This address is only for CodeChatter's own services.");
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
}
