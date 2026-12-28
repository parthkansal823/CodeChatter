/** An Android app, for the phone that has its link (app-links.service.ts). Nobody has to be signed in, so what goes wrong is said in plain words, not JSON. */
import { ConflictException, Controller, Get, Inject, Logger, Param, Req, Res } from "@nestjs/common";
import type { Request, Response } from "express";
import type { Redis } from "ioredis";

import { RateLimiter } from "../ai/rate-limit.js";
import { Public } from "../auth/public.decorator.js";
import { addressKey } from "../common/api-limits.js";
import { VALKEY } from "../infra/tokens.js";
import { RunnerUnavailableError } from "../runner/runner.client.js";
import { AppLinksService } from "./app-links.service.js";
import { sendDownload } from "./send-download.js";

@Public()
@Controller("apps")
export class AppLinksController {
  private readonly logger = new Logger(AppLinksController.name);
  private readonly phones: RateLimiter;

  constructor(
    @Inject(VALKEY) redis: Redis,
    private readonly links: AppLinksService,
  ) {
    // For an address, which a classroom can share. Each is a whole app read out of a sandbox.
    this.phones = new RateLimiter(redis, { limit: 60, windowSeconds: 60, prefix: "app-links" });
  }

  @Get(":token")
  async app(@Param("token") token: string, @Req() request: Request, @Res() response: Response): Promise<void> {
    response.set("X-Robots-Tag", "noindex, nofollow");
    const say = (status: number, text: string) => void response.status(status).set("Cache-Control", "no-store").type("text/plain").send(text);
    const limit = await this.phones.hit(addressKey(request.ip ?? "unknown"));
    if (!limit.allowed) return say(429, `That's a lot of downloads. Try again in ${limit.retryAfterSeconds} seconds.`);
    try {
      const app = await this.links.open(token);
      if (!app) return say(404, "This link has run out. Make a new one in the room.");
      await sendDownload(app, response);
    } catch (error) {
      if (error instanceof ConflictException) return say(410, "This app isn't there any more. Make a new link in the room.");
      if (!(error instanceof RunnerUnavailableError)) this.logger.warn(`app link: ${String(error)}`);
      say(503, "The room can't be reached just now. Try again in a minute.");
    }
  }
}
