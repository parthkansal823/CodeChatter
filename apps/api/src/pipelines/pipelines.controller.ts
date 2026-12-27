/** A room's pipelines: asking its sandbox about them (apps/runner/src/pipelines.ts), and turning on what starts them by themselves, which goes in the audit log. */
import type { AuthSession } from "@codechatter/auth";
import { PipelineInput, PipelineRunId, PipelineStartsInput, PipelineStepId, RoomCode, type PipelineStartsView } from "@codechatter/contracts";
import { Body, Controller, ForbiddenException, Get, HttpCode, Param, Post, Req, Res, ServiceUnavailableException } from "@nestjs/common";
import type { Request, Response } from "express";

import { AuditService } from "../audit/audit.service.js";
import { CurrentSession } from "../auth/current-session.decorator.js";
import { ZodPipe } from "../common/zod.pipe.js";
import { RoomsService } from "../rooms/rooms.service.js";
import { RunnerClient, RunnerUnavailableError } from "../runner/runner.client.js";
import { sendDownload } from "../sandbox/send-download.js";
import { PipelineStartsService } from "./pipeline-starts.service.js";

@Controller("rooms/:roomId/pipelines")
export class PipelinesController {
  constructor(
    private readonly rooms: RoomsService,
    private readonly runner: RunnerClient,
    private readonly starts: PipelineStartsService,
    private readonly audit: AuditService,
  ) {}

  @Post()
  @HttpCode(200)
  async ask(@CurrentSession() session: AuthSession, @Param("roomId", new ZodPipe(RoomCode)) roomId: string, @Body(new ZodPipe(PipelineInput)) input: PipelineInput): Promise<unknown> {
    return this.answered(roomId, session, () => this.runner.pipelines(roomId, input.op === "start" ? { ...input, trigger: "manual" } : input, session.user));
  }

  /** What a step kept, as a zip. */
  @Get("runs/:run/kept/:step")
  async kept(
    @CurrentSession() session: AuthSession,
    @Param("roomId", new ZodPipe(RoomCode)) roomId: string,
    @Param("run", new ZodPipe(PipelineRunId)) run: string,
    @Param("step", new ZodPipe(PipelineStepId)) step: string,
    @Res() response: Response,
  ): Promise<void> {
    await sendDownload(await this.answered(roomId, session, () => this.runner.pipelineKept(roomId, run, step, session.user)), response);
  }

  private async answered<T>(roomId: string, session: AuthSession, ask: () => Promise<T>): Promise<T> {
    const { room } = await this.rooms.require(roomId, session.user.id, "code.run");
    if (room.kind === "interview") throw new ForbiddenException("This isn't available in an interview.");
    try {
      return await ask();
    } catch (error) {
      if (error instanceof RunnerUnavailableError) throw new ServiceUnavailableException(error.message);
      throw error;
    }
  }

  @Get("starts")
  list(@CurrentSession() session: AuthSession, @Param("roomId", new ZodPipe(RoomCode)) roomId: string): Promise<PipelineStartsView[]> {
    return this.starts.list(roomId, session.user.id);
  }

  @Post("starts")
  @HttpCode(200)
  async set(@CurrentSession() session: AuthSession, @Param("roomId", new ZodPipe(RoomCode)) roomId: string, @Body(new ZodPipe(PipelineStartsInput)) input: PipelineStartsInput, @Req() request: Request): Promise<PipelineStartsView> {
    const { orgId, view } = await this.starts.set(roomId, session.user, input);
    await this.audit.record({ orgId, actorId: session.user.id, action: view.enabled ? "pipeline.on" : "pipeline.off", targetType: "room", targetId: roomId, data: { path: view.path } }, request);
    return view;
  }
}
