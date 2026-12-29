/** Your status, your schedule for Do not disturb, and the statuses of the people you share a room with. */
import type { AuthSession } from "@codechatter/auth";
import { QuietHours, StatusInput } from "@codechatter/contracts";
import { Body, Controller, Get, Put } from "@nestjs/common";
import type { z } from "zod";

import { CurrentSession } from "../auth/current-session.decorator.js";
import { ZodPipe } from "../common/zod.pipe.js";
import { StatusService } from "./status.service.js";

@Controller("me")
export class StatusController {
  constructor(private readonly statuses: StatusService) {}

  @Get("statuses")
  list(@CurrentSession() session: AuthSession) {
    return this.statuses.list(session.user.id);
  }

  @Put("status")
  set(@CurrentSession() session: AuthSession, @Body(new ZodPipe(StatusInput)) input: z.output<typeof StatusInput>) {
    return this.statuses.set(session.user.id, input);
  }

  @Get("quiet-hours")
  async quietHours(@CurrentSession() session: AuthSession) {
    return { hours: await this.statuses.quietHours(session.user.id) };
  }

  /** No times turns it off. */
  @Put("quiet-hours")
  async setQuietHours(@CurrentSession() session: AuthSession, @Body(new ZodPipe(QuietHours)) input: QuietHours) {
    return { hours: await this.statuses.setQuietHours(session.user.id, input) };
  }
}
