/** Authorize room access before checking browser-parsed package coordinates against OSV. */
import type { AuthSession } from "@codechatter/auth";
import { DependencyCheckInput, RoomCode, type DependencyCheckResponse } from "@codechatter/contracts";
import { Body, Controller, Header, HttpCode, HttpException, HttpStatus, Inject, Param, Post } from "@nestjs/common";
import type { Redis } from "ioredis";

import { RateLimiter } from "../ai/rate-limit.js";
import { CurrentSession } from "../auth/current-session.decorator.js";
import { ZodPipe } from "../common/zod.pipe.js";
import { VALKEY } from "../infra/tokens.js";
import { RoomsService } from "../rooms/rooms.service.js";
import { DependenciesService } from "./dependencies.service.js";

@Controller("rooms/:roomId/dependencies")
export class DependenciesController {
  /** The tool checks when it's opened and at most every ten seconds after. One check can be thousands of packages, and every room shares what we may ask OSV. */
  private readonly limiter: RateLimiter;

  constructor(
    private readonly rooms: RoomsService,
    private readonly dependencies: DependenciesService,
    @Inject(VALKEY) redis: Redis,
  ) {
    this.limiter = new RateLimiter(redis, { limit: 20, windowSeconds: 60, prefix: "dependencies:rate" });
  }

  @Post("check")
  @HttpCode(200)
  @Header("Cache-Control", "private, no-store")
  async check(
    @CurrentSession() session: AuthSession,
    @Param("roomId", new ZodPipe(RoomCode)) roomId: string,
    @Body(new ZodPipe(DependencyCheckInput)) input: DependencyCheckInput,
  ): Promise<DependencyCheckResponse> {
    await this.rooms.require(roomId, session.user.id, "room.view");
    const limit = await this.limiter.hit(session.user.id);
    if (!limit.allowed) throw new HttpException(`That's a lot of checks. Try again in ${limit.retryAfterSeconds} seconds.`, HttpStatus.TOO_MANY_REQUESTS);
    return this.dependencies.check(input.packages);
  }
}
