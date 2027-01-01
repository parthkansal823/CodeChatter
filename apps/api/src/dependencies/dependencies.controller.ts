/** A room's packages: the known problems of those it has (from OSV), and finding another to add. */
import type { AuthSession } from "@codechatter/auth";
import {
  DependencyCheckInput, PackageLookupInput, PackageSearchInput, RoomCode, type DependencyCheckResponse, type PackageDetails, type PackageSearchResponse,
} from "@codechatter/contracts";
import { Body, Controller, Get, Header, HttpCode, HttpException, HttpStatus, Inject, Param, Post, Query } from "@nestjs/common";
import type { Redis } from "ioredis";

import { RateLimiter } from "../ai/rate-limit.js";
import { CurrentSession } from "../auth/current-session.decorator.js";
import { ZodPipe } from "../common/zod.pipe.js";
import { VALKEY } from "../infra/tokens.js";
import { RoomsService } from "../rooms/rooms.service.js";
import { DependenciesService } from "./dependencies.service.js";
import { PackagesService } from "./packages.service.js";

@Controller("rooms/:roomId/dependencies")
export class DependenciesController {
  /** The tool checks when it's opened and at most every ten seconds after. One check can be thousands of packages, and every room shares what we may ask OSV. */
  private readonly limiter: RateLimiter;
  /** Words are looked for as they're typed, and the registries count every room's requests as ours. */
  private readonly lookups: RateLimiter;

  constructor(
    private readonly rooms: RoomsService,
    private readonly dependencies: DependenciesService,
    private readonly packages: PackagesService,
    @Inject(VALKEY) redis: Redis,
  ) {
    this.limiter = new RateLimiter(redis, { limit: 20, windowSeconds: 60, prefix: "dependencies:rate" });
    this.lookups = new RateLimiter(redis, { limit: 60, windowSeconds: 60, prefix: "packages:rate" });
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

  @Get("search")
  @Header("Cache-Control", "private, no-store")
  async search(
    @CurrentSession() session: AuthSession,
    @Param("roomId", new ZodPipe(RoomCode)) roomId: string,
    @Query(new ZodPipe(PackageSearchInput)) { source, q }: PackageSearchInput,
  ): Promise<PackageSearchResponse> {
    await this.mayLookUp(roomId, session.user.id);
    return this.packages.search(source, q);
  }

  @Get("package")
  @Header("Cache-Control", "private, no-store")
  async details(
    @CurrentSession() session: AuthSession,
    @Param("roomId", new ZodPipe(RoomCode)) roomId: string,
    @Query(new ZodPipe(PackageLookupInput)) { source, name }: PackageLookupInput,
  ): Promise<PackageDetails> {
    await this.mayLookUp(roomId, session.user.id);
    return this.packages.details(source, name);
  }

  /** Only for those who could add one: it's installed in a terminal. */
  private async mayLookUp(roomId: string, userId: string): Promise<void> {
    await this.rooms.require(roomId, userId, "terminal.open");
    const limit = await this.lookups.hit(userId);
    if (!limit.allowed) throw new HttpException(`That's a lot of searches. Try again in ${limit.retryAfterSeconds} seconds.`, HttpStatus.TOO_MANY_REQUESTS);
  }
}
