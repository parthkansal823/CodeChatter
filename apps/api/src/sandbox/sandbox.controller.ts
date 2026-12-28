import type { AuthSession } from "@codechatter/auth";
import { AndroidAccept, AndroidAppFile, can, DataSummaryInput, EvalInput, FlowInput, AutomationInput, INSTALLS_MINUTES, INTERNET_OFF_BY_POLICY, LatexInput, LakehouseInput, LighthouseInput, McpInput, WerkInput, RoomCode, SandboxImageInput, SandboxSizeInput, type AndroidAppLink, type AndroidLicence, type AndroidStatus, type DataSummary, type DevServerStatus, type McpOutput, type RoomAnalysis, type RoomCheck, type SandboxStatus } from "@codechatter/contracts";
import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, HttpCode, Inject, Param, Post, Put, Query, Req, Res, ServiceUnavailableException } from "@nestjs/common";
import type { Request, Response } from "express";
import { z } from "zod";

import { AuditService } from "../audit/audit.service.js";
import { CurrentSession } from "../auth/current-session.decorator.js";
import { ZodPipe } from "../common/zod.pipe.js";
import type { Env } from "../config/env.js";
import { isGuest } from "../demo/guest-domain.js";
import { ENV, PREVIEW_HOSTS } from "../infra/tokens.js";
import { createPreviewTicket, type PreviewHosts } from "../preview/preview-proxy.js";
import { RoomsService } from "../rooms/rooms.service.js";
import { RunnerClient, RunnerUnavailableError } from "../runner/runner.client.js";
import { AppLinksService } from "./app-links.service.js";
import { sendDownload } from "./send-download.js";

/** `path` to open at, and `frame` for the room's own browser (a cookie that works in a frame, and the bridge in its pages). */
const PreviewInput = z.object({ port: z.number().int().min(1).max(65535), path: z.string().max(2000).startsWith("/").optional(), frame: z.boolean().optional() });
const FormatInput = z.object({
  path: z.string().min(1).max(1024),
  language: z.enum(["python", "c", "cpp", "shell", "go", "rust", "java", "prettier"]),
  // The API takes JSON bodies up to 1 MB; the editor sends files up to 512 KB.
  text: z.string().max(600_000),
  tabSize: z.number().int().min(1).max(8),
  insertSpaces: z.boolean(),
});

/** The room's sandbox: live status (ports, CPU, memory), restart, package installs, and preview links. */
@Controller("rooms/:roomId")
export class SandboxController {
  constructor(
    private readonly rooms: RoomsService,
    private readonly runner: RunnerClient,
    private readonly audit: AuditService,
    private readonly appLinks: AppLinksService,
    @Inject(ENV) private readonly env: Env,
    @Inject(PREVIEW_HOSTS) private readonly hosts: PreviewHosts,
  ) {}

  @Get("sandbox")
  async status(@CurrentSession() session: AuthSession, @Param("roomId") roomId: string): Promise<SandboxStatus & { previews: boolean }> {
    const room = this.room(roomId);
    await this.rooms.require(room, session.user.id, "room.view");
    const status = await this.runner
      .status(room, session.user)
      .catch((): SandboxStatus => ({ running: false, ports: [], cpuPercent: null, memory: null, processes: null, disk: null, installs: null, image: { choice: null, offered: false }, size: null }));
    return { ...status, previews: this.hosts.enabled };
  }

  /**
   * Package installs (ADR 0007): the owner lets the sandbox reach package
   * registries, and nothing else, for an hour. Recorded in the audit log.
   */
  @Put("sandbox/installs")
  async allowInstalls(@CurrentSession() session: AuthSession, @Param("roomId") roomId: string, @Req() request: Request) {
    const { room, policy } = await this.rooms.require(this.room(roomId), session.user.id, "sandbox.network");
    if (!policy.internet) throw new ForbiddenException(INTERNET_OFF_BY_POLICY);
    const installs = await this.runner.allowInstalls(room.id, session.user, INSTALLS_MINUTES);
    await this.audit.record({ orgId: room.orgId, actorId: session.user.id, action: "sandbox.installs.allow", targetType: "room", targetId: room.id, data: installs }, request);
    return installs;
  }

  /**
   * The room's sandbox image (base or full, when this server has both), the owner's to pick:
   * its sandbox restarts into it at once, files kept.
   */
  @Put("sandbox/image")
  @HttpCode(200)
  async setImage(@CurrentSession() session: AuthSession, @Param("roomId") roomId: string, @Body(new ZodPipe(SandboxImageInput)) input: z.infer<typeof SandboxImageInput>, @Req() request: Request) {
    const { room } = await this.rooms.require(this.room(roomId), session.user.id, "room.manage");
    await this.rooms.setSandboxImage(room.id, input.image);
    await this.audit.record({ orgId: room.orgId, actorId: session.user.id, action: "sandbox.image", targetType: "room", targetId: room.id, data: { image: input.image } }, request);
    await this.runner.restart(room.id, session.user);
    return { ok: true };
  }

  /**
   * How large the room's sandbox is, where this server has a larger size: the owner's to pick, and its sandbox restarts into it at once, files
   * kept. A demo guest's room stays the usual size.
   */
  @Put("sandbox/size")
  @HttpCode(200)
  async setSize(@CurrentSession() session: AuthSession, @Param("roomId") roomId: string, @Body(new ZodPipe(SandboxSizeInput)) input: z.infer<typeof SandboxSizeInput>, @Req() request: Request) {
    const { room } = await this.rooms.require(this.room(roomId), session.user.id, "room.manage");
    if (input.size === "large" && isGuest(session.user.email)) throw new ForbiddenException("Rooms in the demo have one size. Make an account for a larger one.");
    await this.rooms.setSandboxSize(room.id, input.size);
    await this.audit.record({ orgId: room.orgId, actorId: session.user.id, action: "sandbox.size", targetType: "room", targetId: room.id, data: { size: input.size } }, request);
    await this.runner.restart(room.id, session.user);
    return { ok: true };
  }

  @Delete("sandbox/installs")
  @HttpCode(200)
  async stopInstalls(@CurrentSession() session: AuthSession, @Param("roomId") roomId: string, @Req() request: Request) {
    const { room } = await this.rooms.require(this.room(roomId), session.user.id, "sandbox.network");
    await this.runner.stopInstalls(room.id, session.user);
    await this.audit.record({ orgId: room.orgId, actorId: session.user.id, action: "sandbox.installs.stop", targetType: "room", targetId: room.id }, request);
    return { ok: true };
  }

  /** Whether the Android SDK's licence is accepted in this room, and which of its parts builds have downloaded. */
  @Get("sandbox/android")
  async android(@CurrentSession() session: AuthSession, @Param("roomId") roomId: string): Promise<AndroidStatus> {
    const { room } = await this.rooms.require(this.room(roomId), session.user.id, "room.view");
    return this.runner.androidStatus(room.id, session.user);
  }

  /** What the licence says, from Google. Whoever may open the room's network may accept it, as nothing's downloaded without either. */
  @Get("sandbox/android/licence")
  async androidLicence(@CurrentSession() session: AuthSession, @Param("roomId") roomId: string): Promise<AndroidLicence> {
    const { room, policy } = await this.rooms.require(this.room(roomId), session.user.id, "sandbox.network");
    if (!policy.internet) throw new ForbiddenException(INTERNET_OFF_BY_POLICY);
    return this.runner.androidLicence(room.id, session.user);
  }

  @Put("sandbox/android/licence")
  async acceptAndroid(@CurrentSession() session: AuthSession, @Param("roomId") roomId: string, @Body(new ZodPipe(AndroidAccept)) input: AndroidAccept, @Req() request: Request): Promise<AndroidStatus> {
    const { room, policy } = await this.rooms.require(this.room(roomId), session.user.id, "sandbox.network");
    if (!policy.internet) throw new ForbiddenException(INTERNET_OFF_BY_POLICY);
    const status = await this.runner.acceptAndroid(room.id, input, session.user);
    await this.audit.record({ orgId: room.orgId, actorId: session.user.id, action: "sandbox.android.accept", targetType: "room", targetId: room.id, data: { licence: "android-sdk-license", hash: input.hash } }, request);
    return status;
  }

  /** An app that a build made (`path` is one of the room's list), to download here. */
  @Get("sandbox/android/app")
  async androidApp(@CurrentSession() session: AuthSession, @Param("roomId") roomId: string, @Query(new ZodPipe(AndroidAppFile)) { path }: AndroidAppFile, @Res() response: Response): Promise<void> {
    const { room } = await this.rooms.require(this.room(roomId), session.user.id, "code.run");
    await sendDownload(await this.runner.androidApp(room.id, path, session.user), response);
  }

  /** A short-lived link to it, for a phone, which isn't signed in (app-links.service.ts). */
  @Post("sandbox/android/link")
  async androidLink(@CurrentSession() session: AuthSession, @Param("roomId") roomId: string, @Body(new ZodPipe(AndroidAppFile)) { path }: AndroidAppFile, @Req() request: Request): Promise<AndroidAppLink> {
    const { room } = await this.rooms.require(this.room(roomId), session.user.id, "code.run");
    const link = await this.appLinks.make(room.id, session.user, path);
    await this.audit.record({ orgId: room.orgId, actorId: session.user.id, action: "sandbox.android.link", targetType: "room", targetId: room.id, data: { path } }, request);
    return link;
  }

  /** The dev server from .codechatter/room.json (apps/runner/src/dev-server.ts): its settings and whether it runs. */
  @Get("dev")
  async devStatus(@CurrentSession() session: AuthSession, @Param("roomId") roomId: string): Promise<DevServerStatus> {
    const { room } = await this.rooms.require(this.room(roomId), session.user.id, "room.view");
    return this.runner.dev(room.id, session.user, "GET");
  }

  /**
   * Start (or restart) it, in a terminal everyone in the room can watch. It
   * runs commands from a file anyone with edit rights can change, so it needs
   * terminal rights, like a terminal.
   */
  @Post("dev")
  @HttpCode(200)
  async startDev(@CurrentSession() session: AuthSession, @Param("roomId") roomId: string, @Req() request: Request): Promise<DevServerStatus> {
    const { room } = await this.rooms.require(this.room(roomId), session.user.id, "terminal.open");
    const status = await this.runner.dev(room.id, session.user, "POST");
    await this.audit.record({ orgId: room.orgId, actorId: session.user.id, action: "dev.start", targetType: "room", targetId: room.id }, request);
    return status;
  }

  @Delete("dev")
  @HttpCode(200)
  async stopDev(@CurrentSession() session: AuthSession, @Param("roomId") roomId: string, @Req() request: Request): Promise<DevServerStatus> {
    const { room } = await this.rooms.require(this.room(roomId), session.user.id, "terminal.open");
    const status = await this.runner.dev(room.id, session.user, "DELETE");
    await this.audit.record({ orgId: room.orgId, actorId: session.user.id, action: "dev.stop", targetType: "room", targetId: room.id }, request);
    return status;
  }

  /** Restarting ends every run and terminal in the room, so it needs terminal rights. */
  @Post("sandbox/restart")
  @HttpCode(200)
  async restart(@CurrentSession() session: AuthSession, @Param("roomId") roomId: string) {
    const room = this.room(roomId);
    await this.rooms.require(room, session.user.id, "terminal.open");
    await this.runner.restart(room, session.user);
    return { ok: true };
  }

  /**
   * Format document for languages the browser can't format (apps/runner/src/format.ts).
   * The formatter runs in the sandbox, and its result changes the file, so it needs edit rights.
   */
  @Post("format")
  @HttpCode(200)
  async format(@CurrentSession() session: AuthSession, @Param("roomId") roomId: string, @Body(new ZodPipe(FormatInput)) input: z.infer<typeof FormatInput>) {
    const room = this.room(roomId);
    await this.rooms.require(room, session.user.id, "files.edit");
    try {
      return await this.runner.format(room, session.user, input);
    } catch (error) {
      if (error instanceof RunnerUnavailableError) throw new ServiceUnavailableException(error.message);
      throw error;
    }
  }

  /**
   * Check every file (apps/runner/src/check.ts), for the Problems tab's files nobody has open:
   * the project-wide checkers run the room's code's tools in the sandbox, so it needs Run rights.
   */
  @Post("check")
  @HttpCode(200)
  async check(@CurrentSession() session: AuthSession, @Param("roomId") roomId: string): Promise<RoomCheck> {
    const room = this.room(roomId);
    await this.rooms.require(room, session.user.id, "code.run");
    try {
      return await this.runner.check(room, session.user);
    } catch (error) {
      if (error instanceof RunnerUnavailableError) throw new ServiceUnavailableException(error.message);
      throw error;
    }
  }

  /** The Lakehouse tool (apps/runner/src/lakehouse.ts): it reads in the sandbox, so it needs Run rights, and an interview isn't the place for it. */
  @Post("lakehouse")
  @HttpCode(200)
  async lakehouse(@CurrentSession() session: AuthSession, @Param("roomId") roomId: string, @Body(new ZodPipe(LakehouseInput)) input: LakehouseInput): Promise<unknown> {
    const code = this.room(roomId);
    const { room } = await this.rooms.require(code, session.user.id, "code.run");
    if (room.kind === "interview") throw new ForbiddenException("This isn't available in an interview.");
    try {
      return await this.runner.lakehouse(code, input, session.user);
    } catch (error) {
      if (error instanceof RunnerUnavailableError) throw new ServiceUnavailableException(error.message);
      throw error;
    }
  }

  /** The Flow tool (apps/runner/src/flow.ts): dbt runs the room's recipes in the sandbox, so it needs Run rights, and an interview isn't the place for it. */
  @Post("flow")
  @HttpCode(200)
  async flow(@CurrentSession() session: AuthSession, @Param("roomId") roomId: string, @Body(new ZodPipe(FlowInput)) input: FlowInput): Promise<unknown> {
    const code = this.room(roomId);
    const { room } = await this.rooms.require(code, session.user.id, "code.run");
    if (room.kind === "interview") throw new ForbiddenException("This isn't available in an interview.");
    try {
      return await this.runner.flow(code, input, session.user);
    } catch (error) {
      if (error instanceof RunnerUnavailableError) throw new ServiceUnavailableException(error.message);
      throw error;
    }
  }

  /** Lighthouse on one of the room's servers, from the room's browser: it runs a browser in the sandbox, so it needs Run rights. */
  @Post("lighthouse")
  @HttpCode(200)
  async lighthouse(@CurrentSession() session: AuthSession, @Param("roomId") roomId: string, @Body(new ZodPipe(LighthouseInput)) input: LighthouseInput): Promise<unknown> {
    const code = this.room(roomId);
    const { room } = await this.rooms.require(code, session.user.id, "code.run");
    if (room.kind === "interview") throw new ForbiddenException("This isn't available in an interview.");
    try {
      return await this.runner.lighthouse(code, input, session.user);
    } catch (error) {
      if (error instanceof RunnerUnavailableError) throw new ServiceUnavailableException(error.message);
      throw error;
    }
  }

  /** Automations (apps/runner/src/automations.ts): a run is the room's code in the sandbox, so it needs Run rights, and so does what it found, as a run's data can be anything. An interview isn't the place for it. */
  @Post("automations")
  @HttpCode(200)
  async automations(@CurrentSession() session: AuthSession, @Param("roomId") roomId: string, @Body(new ZodPipe(AutomationInput)) input: AutomationInput): Promise<unknown> {
    const code = this.room(roomId);
    const { room } = await this.rooms.require(code, session.user.id, "code.run");
    if (room.kind === "interview") throw new ForbiddenException("This isn't available in an interview.");
    // A browser can't give a run connections, hosts to reach or variables: the API gives it the room's (RunnerClient).
    if (input.op === "run" || input.op === "resume") {
      delete input.connections;
      delete input.internet;
      delete input.variables;
    }
    try {
      return await this.runner.automations(code, input, session.user);
    } catch (error) {
      if (error instanceof RunnerUnavailableError) throw new ServiceUnavailableException(error.message);
      throw error;
    }
  }

  /** LaTeX (apps/runner/src/latex.ts): building runs the room's files in the sandbox, so it needs Run rights. Anyone in the room may read the PDF. An interview isn't the place for it. */
  @Post("latex")
  @HttpCode(200)
  async latex(@CurrentSession() session: AuthSession, @Param("roomId") roomId: string, @Body(new ZodPipe(LatexInput)) input: LatexInput): Promise<unknown> {
    const code = this.room(roomId);
    const { room } = await this.rooms.require(code, session.user.id, input.op === "build" ? "code.run" : "room.view");
    if (room.kind === "interview") throw new ForbiddenException("This isn't available in an interview.");
    try {
      return await this.runner.latex(code, input, session.user);
    } catch (error) {
      if (error instanceof RunnerUnavailableError) throw new ServiceUnavailableException(error.message);
      throw error;
    }
  }

  /** Explain this data (apps/runner/src/data-summary.ts): DuckDB's numbers for a table of results, worked out in the sandbox, so it needs Run rights. */
  @Post("data/summary")
  @HttpCode(200)
  async dataSummary(@CurrentSession() session: AuthSession, @Param("roomId") roomId: string, @Body(new ZodPipe(DataSummaryInput)) input: DataSummaryInput): Promise<DataSummary> {
    const code = this.room(roomId);
    const { room } = await this.rooms.require(code, session.user.id, "code.run");
    if (room.kind === "interview") throw new ForbiddenException("This isn't available in an interview.");
    try {
      return await this.runner.dataSummary(code, input, session.user);
    } catch (error) {
      if (error instanceof RunnerUnavailableError) throw new ServiceUnavailableException(error.message);
      throw error;
    }
  }

  /** The MCP tool (apps/runner/src/mcp.ts): it starts programs in the sandbox, so it needs Run rights, and an interview isn't the place for it. */
  @Post("mcp")
  @HttpCode(200)
  async mcp(@CurrentSession() session: AuthSession, @Param("roomId") roomId: string, @Body(new ZodPipe(McpInput)) input: McpInput): Promise<McpOutput> {
    const code = this.room(roomId);
    const { room } = await this.rooms.require(code, session.user.id, "code.run");
    if (room.kind === "interview") throw new ForbiddenException("The MCP tool isn't available in an interview.");
    try {
      return await this.runner.mcp(code, input, session.user);
    } catch (error) {
      if (error instanceof RunnerUnavailableError) throw new ServiceUnavailableException(error.message);
      throw error;
    }
  }

  /**
   * A prompt's evals (apps/runner/src/evals.ts): promptfoo in the sandbox, so it needs Run rights, calling the AI, so it needs those too.
   * Trying prompts isn't part of an interview. Streams NDJSON EvalEvents.
   */
  @Post("evals")
  async evals(@CurrentSession() session: AuthSession, @Param("roomId") roomId: string, @Body(new ZodPipe(EvalInput)) input: EvalInput, @Res() res: Response): Promise<void> {
    const code = this.room(roomId);
    const { room, role } = await this.rooms.require(code, session.user.id, "code.run");
    if (!can(role, "room.chat") || room.kind === "interview") throw new ForbiddenException("You can't run evals in this room.");
    const gone = new AbortController();
    res.on("close", () => {
      if (!res.writableFinished) gone.abort();
    });
    let answer: globalThis.Response;
    try {
      answer = await this.runner.evals(code, input, session.user, gone.signal);
    } catch (error) {
      if (error instanceof RunnerUnavailableError) throw new ServiceUnavailableException(error.message);
      throw error;
    }
    await this.relay(answer, res);
  }

  /**
   * A task for Werk, n8n's open-source agent (apps/runner/src/werk.ts), in the room's sandbox: looking needs Run rights and the AI's,
   * and changing files needs a terminal's too, as it runs what it likes in there. The AI gateway checks the organisation's AI rules
   * on each call it makes. Streams NDJSON WerkEvents.
   */
  @Post("werk")
  async werk(@CurrentSession() session: AuthSession, @Param("roomId") roomId: string, @Body(new ZodPipe(WerkInput)) input: WerkInput, @Res() res: Response): Promise<void> {
    const code = this.room(roomId);
    const { room, role } = await this.rooms.require(code, session.user.id, "code.run");
    if (!can(role, "room.chat") || room.kind === "interview") throw new ForbiddenException("Werk isn't available in this room.");
    if (input.mode === "change" && !(can(role, "files.edit") && can(role, "terminal.open"))) throw new ForbiddenException("You can ask Werk about this room's files, but not have it change them.");
    const gone = new AbortController();
    res.on("close", () => {
      if (!res.writableFinished) gone.abort();
    });
    let answer: globalThis.Response;
    try {
      answer = await this.runner.werk(code, input, session.user, gone.signal);
    } catch (error) {
      if (error instanceof RunnerUnavailableError) throw new ServiceUnavailableException(error.message);
      throw error;
    }
    await this.relay(answer, res);
  }

  /** Passes on a stream of NDJSON from the runner as it comes. */
  private async relay(answer: globalThis.Response, res: Response): Promise<void> {
    res.status(200);
    res.setHeader("Content-Type", "application/x-ndjson");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders();
    try {
      const reader = answer.body!.getReader();
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        res.write(value);
      }
    } catch {
      // The person stopped it or left, or the runner went away: either way, the stream ends here.
    }
    res.end();
  }

  /** The Analysis tool (apps/runner/src/analysis.ts): it runs tools in the sandbox, like checking every file, so it needs Run rights. */
  @Post("analysis")
  @HttpCode(200)
  async analysis(@CurrentSession() session: AuthSession, @Param("roomId") roomId: string): Promise<RoomAnalysis> {
    const room = this.room(roomId);
    await this.rooms.require(room, session.user.id, "code.run");
    try {
      return await this.runner.analysis(room, session.user);
    } catch (error) {
      if (error instanceof RunnerUnavailableError) throw new ServiceUnavailableException(error.message);
      throw error;
    }
  }

  /** A one-time link that opens a dev server's preview on its own origin. */
  @Post("preview")
  @HttpCode(200)
  async preview(@CurrentSession() session: AuthSession, @Param("roomId") roomId: string, @Body(new ZodPipe(PreviewInput)) input: z.infer<typeof PreviewInput>) {
    const room = this.room(roomId);
    await this.rooms.require(room, session.user.id, "room.view");
    if (!this.hosts.enabled) throw new ServiceUnavailableException("Live preview needs PREVIEW_ORIGIN to be configured.");
    return { url: createPreviewTicket({ env: this.env, hosts: this.hosts }, { roomId: room, port: input.port }, { id: session.user.id, name: session.user.name, sessionId: session.session.id }, { path: input.path, frame: input.frame }) };
  }

  private room(roomId: string): string {
    const parsed = RoomCode.safeParse(roomId);
    if (!parsed.success) throw new BadRequestException("Unknown room.");
    return parsed.data;
  }
}
