import type { AuthSession } from "@codechatter/auth";
import {
  AiRestoreInput,
  HIDDEN_PREFIX,
  isPrivateFile,
  AiChatInput,
  AiCompleteInput,
  AiPromptInput,
  AiRetrieveInput,
  can,
  RoomCode,
  type AiCompletion,
  type AiPromptModels,
  type AiRestored,
  type AiStatus,
  type AiStreamEvent,
  type AiTrace,
  type AiTraceSource,
  type Steered,
  type CodebaseHits,
  type AiTokenCount,
  type AiUsage,
} from "@codechatter/contracts";
import {
  BadGatewayException,
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  GatewayTimeoutException,
  Get,
  HttpCode,
  HttpException,
  HttpStatus,
  Logger,
  Param,
  Post,
  Query,
  Res,
  ServiceUnavailableException,
} from "@nestjs/common";
import type { Response } from "express";

import { CurrentSession } from "../auth/current-session.decorator.js";
import { ZodPipe } from "../common/zod.pipe.js";
import { InterviewsService } from "../interviews/interviews.service.js";
import { RoomsService } from "../rooms/rooms.service.js";
import { RunnerClient, RunnerUnavailableError } from "../runner/runner.client.js";
import { RoomWatchService } from "../security/room-watch.service.js";
import { AiService, type RoomAi } from "./ai.service.js";
import { buildCompletionRequest, cleanCompletion, completionLimitMessage, completionTimeoutMs, completionUsage } from "./complete.js";
import type { RunContext, SummaryContext } from "./context.js";
import { buildModelRequest, type ModelRequest } from "./prompts.js";
import { describeAiError, logDetail, type AiProvider, type StreamPiece } from "./providers.js";
import { ABOUT_MARKS, type SecretShield } from "./secret-shield.js";
import { SecretShields } from "./secret-shield.service.js";
import { steeredIn } from "./steered.js";
import { MOST_TRACE_CHARS } from "./traces.js";
import { rateLimitMessage } from "./rate-limit.js";
import { AiTraces } from "./traces.service.js";
import { formatActivity, formatChat } from "./summary.js";
import { estimateUsage } from "./usage.js";

// A comment line now and then keeps idle proxies from closing the stream
// while a model thinks before its first word.
const HEARTBEAT_MS = 15_000;

const NO_AI_IN_INTERVIEWS = "AI help is off during this interview.";

@Controller()
export class AiController {
  private readonly logger = new Logger("AI");

  constructor(
    private readonly ai: AiService,
    private readonly rooms: RoomsService,
    private readonly runner: RunnerClient,
    private readonly interviews: InterviewsService,
    private readonly traces: AiTraces,
    private readonly shields: SecretShields,
    private readonly watch: RoomWatchService,
  ) {}

  /** Whether AI is set up, for the panel to show the chat or the setup help: a room's, as its organisation can have its own, or the server's. Never includes keys. */
  @Get("ai/status")
  async status(@CurrentSession() session: AuthSession, @Query("room", new ZodPipe(RoomCode.optional())) roomId?: string): Promise<AiStatus> {
    if (!roomId) return this.ai.status();
    const { room } = await this.rooms.require(roomId, session.user.id, "room.view");
    return this.ai.status(await this.ai.forOrg(room.orgId));
  }

  /** Your own request and token counts, and where you stand against the rate limit. */
  @Get("ai/usage")
  usage(@CurrentSession() session: AuthSession): Promise<AiUsage> {
    return this.ai.usage(session.user.id);
  }

  /** Streams one answer as Server-Sent Events (AiStreamEvent per `data:` line). */
  @Post("rooms/:roomId/ai/chat")
  async chat(
    @CurrentSession() session: AuthSession,
    @Param("roomId", new ZodPipe(RoomCode)) roomId: string,
    @Body(new ZodPipe(AiChatInput)) input: AiChatInput,
    @Res() res: Response,
  ): Promise<void> {
    const { provider, traced, ai } = await this.mayAsk(session, roomId);
    if (input.context.image && !provider.settings.vision) {
      throw new BadRequestException("This AI model can't read images. Remove the image and ask in words.");
    }
    await this.countRequest(session, res);

    // Nothing from the room goes on from here with a secret in it.
    const shield = await this.shields.forRoom(roomId);
    let run: RunContext | undefined;
    if (input.context.runOutput) {
      run = await this.runner.snapshot(roomId, session.user).then(
        (snapshot): RunContext => ({ status: "ok", snapshot }),
        (): RunContext => ({ status: "unavailable" }),
      );
    }
    let summary: SummaryContext | undefined;
    if (input.mode === "summary") {
      const minutes = input.context.summary?.minutes ?? 60;
      const since = new Date(Date.now() - minutes * 60_000);
      const [chat, activity] = await Promise.all([this.ai.chatSince(roomId, since), this.ai.activitySince(roomId, since)]);
      const now = Date.now();
      summary = {
        minutes,
        chat: formatChat(chat, now, Math.floor(ai.contextChars * 0.4)),
        activity: formatActivity(activity, roomId, now),
        changes: input.context.summary?.changes ?? "",
      };
    }
    // Piece by piece first, while it's known which file each came from and before any is cut to fit.
    const shown = shield.look(input);
    const found = { ...(run && { run: shield.look(run) }), ...(summary && { summary: shield.look(summary) }) };
    const request = buildModelRequest(shown, { ...found, contextChars: ai.contextChars });
    if (shield.count > 0) request.system = `${request.system}\n\n${ABOUT_MARKS}`;
    await this.streamAnswer(session, roomId, provider, request, shield, res, traced ? { source: "chat", mode: input.mode } : null, steeredIn(shown, found));
  }

  /** The AI's text for a file, with the secrets that file already has back where their marks are. Only for what the person has open and may edit. */
  @Post("rooms/:roomId/ai/restore")
  @HttpCode(200)
  async restore(@CurrentSession() session: AuthSession, @Param("roomId", new ZodPipe(RoomCode)) roomId: string, @Body(new ZodPipe(AiRestoreInput)) input: AiRestoreInput): Promise<AiRestored> {
    await this.rooms.require(roomId, session.user.id, "files.edit");
    return (await this.shields.forRoom(roomId)).restoreInFile(input.path, input.current, input.text);
  }

  /** The models the Prompt Playground may offer here. */
  @Get("rooms/:roomId/ai/models")
  async models(@CurrentSession() session: AuthSession, @Param("roomId", new ZodPipe(RoomCode)) roomId: string): Promise<AiPromptModels> {
    const { room } = await this.rooms.require(roomId, session.user.id, "room.chat");
    return this.ai.promptModels(await this.ai.forOrg(room.orgId));
  }

  /**
   * One prompt exactly as it's written, for the Prompt Playground: nothing of ours goes with it. Streams like chat,
   * and its model has to be one on offer, as a paid provider's other models would be on the owner's bill.
   */
  @Post("rooms/:roomId/ai/prompt")
  async prompt(
    @CurrentSession() session: AuthSession,
    @Param("roomId", new ZodPipe(RoomCode)) roomId: string,
    @Body(new ZodPipe(AiPromptInput)) input: AiPromptInput,
    @Res() res: Response,
  ): Promise<void> {
    const { provider, traced, ai } = await this.mayAsk(session, roomId);
    const offered = await this.ai.promptModels(ai);
    if (!offered.models.includes(input.model)) throw new BadRequestException(`This room isn't offered the model "${input.model}".`);
    await this.countRequest(session, res);
    const shield = await this.shields.forRoom(roomId);
    const request: ModelRequest = {
      system: input.system,
      messages: input.messages,
      ...(input.json && offered.json && { json: true }),
      tuning: {
        model: input.model,
        ...(input.temperature !== undefined && offered.temperature && { temperature: input.temperature }),
        ...(input.maxTokens !== undefined && { maxTokens: input.maxTokens }),
      },
    };
    await this.streamAnswer(session, roomId, provider, request, shield, res, traced ? { source: "prompt", mode: null } : null);
  }

  /** A room's calls to the AI. Whose text can be read is up to the traces (traces.service.ts). */
  @Get("rooms/:roomId/ai/traces")
  async listTraces(@CurrentSession() session: AuthSession, @Param("roomId", new ZodPipe(RoomCode)) roomId: string): Promise<AiTrace[]> {
    const { role } = await this.rooms.require(roomId, session.user.id, "room.chat");
    return this.traces.list(roomId, { userId: session.user.id, canRunCode: can(role, "code.run") });
  }

  /**
   * Ask the codebase: what a search of the room's files found, for the panel to send with the question. It runs in the sandbox, so it
   * needs Run rights as well as the AI, and an interview isn't the place for it.
   */
  @Post("rooms/:roomId/ai/retrieve")
  @HttpCode(200)
  async retrieve(@CurrentSession() session: AuthSession, @Param("roomId", new ZodPipe(RoomCode)) roomId: string, @Body(new ZodPipe(AiRetrieveInput)) input: AiRetrieveInput): Promise<CodebaseHits> {
    const { room, role } = await this.rooms.require(roomId, session.user.id, "code.run");
    if (!can(role, "room.chat") || room.kind === "interview") throw new ForbiddenException("You can't search the code with the AI in this room.");
    await this.rooms.requireAi(room);
    const ai = await this.ai.forOrg(room.orgId);
    if (!ai.provider) throw new ServiceUnavailableException(ai.setup.problem ?? "AI isn't set up on this server.");
    const { embedding } = await this.ai.promptModels(ai);
    try {
      return await this.runner.retrieve(roomId, { ...input, model: embedding }, session.user);
    } catch (error) {
      if (error instanceof RunnerUnavailableError) throw new ServiceUnavailableException(error.message);
      throw error;
    }
  }

  /** The model to ask, if this person may ask it in this room. */
  private async mayAsk(session: AuthSession, roomId: string): Promise<{ provider: AiProvider; traced: boolean; ai: RoomAi }> {
    const { room, role } = await this.rooms.require(roomId, session.user.id, "room.chat");
    await this.rooms.requireAi(room);
    if (role === "candidate") {
      // The interviewer decides, and sees when they used it.
      if (!(await this.interviews.candidateMayUseAi(roomId))) throw new ForbiddenException(NO_AI_IN_INTERVIEWS);
      void this.interviews.noteAiUse(roomId).catch(() => {});
    }
    const ai = await this.ai.forOrg(room.orgId);
    if (!ai.provider) throw new ServiceUnavailableException(ai.setup.problem ?? "AI isn't set up on this server.");
    // An interview keeps its own record: this shouldn't be another about a candidate.
    return { provider: ai.provider, traced: room.kind !== "interview", ai };
  }

  private async countRequest(session: AuthSession, res: Response): Promise<void> {
    const limit = await this.ai.hit(session.user.id);
    if (limit.allowed) return;
    const { requests, windowSeconds } = this.ai.limit;
    res.setHeader("Retry-After", String(limit.retryAfterSeconds));
    throw new HttpException(rateLimitMessage(requests, windowSeconds, limit.retryAfterSeconds), HttpStatus.TOO_MANY_REQUESTS);
  }

  private async streamAnswer(session: AuthSession, roomId: string, provider: AiProvider, asked: ModelRequest, shield: SecretShield, res: Response, trace: { source: AiTraceSource; mode: string | null } | null, steered: Steered[] = []): Promise<void> {
    const request = shield.look(asked);
    res.status(200);
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    // no-transform: compression by a proxy would hold chunks back.
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders();

    const abort = new AbortController();
    // The person pressed Stop or left: stop paying for tokens nobody reads.
    res.on("close", () => abort.abort());
    const send = (event: AiStreamEvent) => res.write(`data: ${JSON.stringify(event)}\n\n`);
    const heartbeat = setInterval(() => res.write(": keep-alive\n\n"), HEARTBEAT_MS);
    if (shield.count > 0) send({ type: "hidden", count: shield.count, names: shield.names.slice(0, 20) });
    if (steered.length > 0) {
      send({ type: "steered", places: steered });
      void this.watch.steered(roomId, session.user.id, steered).catch((error: unknown) => this.logger.warn(`steering not written down: ${String(error)}`));
    }

    const started = Date.now();
    let firstAt: number | null = null;
    let outputChars = 0;
    let output = "";
    let recorded = false;
    let counted: AiTokenCount | null = null;
    let stop: "end" | "length" | "refusal" | null = null;
    let failure: string | null = null;
    const record = async (tokens: AiTokenCount): Promise<AiTokenCount> => {
      recorded = true;
      counted = tokens;
      await this.ai.record(session.user.id, tokens, roomId).catch((error) => this.logger.warn(`AI usage not recorded: ${String(error)}`));
      return tokens;
    };

    try {
      let end: Extract<StreamPiece, { type: "stop" }> | null = null;
      for await (const piece of provider.stream(request, abort.signal)) {
        if (piece.type === "text") {
          firstAt ??= Date.now();
          outputChars += piece.text.length;
          if (output.length < MOST_TRACE_CHARS * 2) output += piece.text;
          send({ type: "delta", text: piece.text });
        } else {
          end = piece;
        }
      }
      const usage = await record(end?.usage ? { ...end.usage, estimated: false } : estimateUsage(request, outputChars));
      const now = Date.now();
      stop = end?.stop ?? "end";
      send({ type: "done", stop: end?.stop ?? "end", usage, timing: { firstMs: (firstAt ?? now) - started, totalMs: now - started } });
    } catch (error) {
      if (!abort.signal.aborted) {
        const settings = request.tuning ? { ...provider.settings, model: request.tuning.model } : provider.settings;
        const message = describeAiError(error, settings, Boolean(request.image));
        this.logger.warn(`AI request failed in room ${roomId}: ${logDetail(error, provider.settings)}`);
        failure = message ?? "The AI request failed.";
        if (message) send({ type: "error", message });
      }
    } finally {
      // Stopped or cut off after some output: the provider still did the work, so count what was produced.
      if (!recorded && outputChars > 0) await record(estimateUsage(request, outputChars));
      if (trace) {
        const tokens = counted as AiTokenCount | null;
        this.traces.record({
          roomId,
          userId: session.user.id,
          source: trace.source,
          mode: trace.mode,
          model: request.tuning?.model ?? provider.settings.model,
          provider: provider.settings.provider,
          status: failure ? "error" : stop === "length" ? "cut" : stop === "refusal" ? "refused" : stop ? "ok" : "stopped",
          error: failure,
          inputTokens: tokens?.inputTokens ?? 0,
          outputTokens: tokens?.outputTokens ?? 0,
          estimated: tokens?.estimated ?? false,
          firstMs: firstAt === null ? null : firstAt - started,
          totalMs: Date.now() - started,
          input: [...(request.system ? [{ role: "system", content: request.system }] : []), ...request.messages],
          output,
        });
      }
      clearInterval(heartbeat);
      res.end();
    }
  }

  /**
   * Ghost text at the cursor: the text to insert there, or "" when the model
   * had nothing useful. Short and quick, with a per-person limit of its own.
   */
  @Post("rooms/:roomId/ai/complete")
  @HttpCode(200)
  async complete(
    @CurrentSession() session: AuthSession,
    @Param("roomId", new ZodPipe(RoomCode)) roomId: string,
    @Body(new ZodPipe(AiCompleteInput)) input: AiCompleteInput,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AiCompletion> {
    // A suggestion is typed into the file: it takes the right to edit as well as to use the AI.
    const { room, role } = await this.rooms.require(roomId, session.user.id, "files.edit");
    if (role === "candidate" && !(await this.interviews.candidateMayUseAi(roomId))) throw new ForbiddenException(NO_AI_IN_INTERVIEWS);
    if (!can(role, "room.chat")) throw new ForbiddenException("You don't have access to do that in this room.");
    await this.rooms.requireAi(room);
    const { provider, setup } = await this.ai.forOrg(room.orgId);
    if (!provider) throw new ServiceUnavailableException(setup.problem ?? "AI isn't set up on this server.");
    // In .env there's nothing for the AI to finish: it isn't shown the values.
    if ((!input.prefix.trim() && !input.suffix.trim()) || isPrivateFile(input.path)) return { text: "" };

    const limit = await this.ai.hitCompletion(session.user.id);
    if (!limit.allowed) {
      res.setHeader("Retry-After", String(limit.retryAfterSeconds));
      throw new HttpException(completionLimitMessage(this.ai.completionLimit, limit.retryAfterSeconds), HttpStatus.TOO_MANY_REQUESTS);
    }

    // Asked at every pause in someone's typing: a .env read a few seconds ago will do.
    const shield = await this.shields.forRoom(roomId, 5_000);
    const request = shield.look(buildCompletionRequest(shield.look(input)));
    // The person typed on (the editor cancels the request) or the model is too slow: stop paying for an answer nobody sees.
    const gone = new AbortController();
    res.on("close", () => {
      if (!res.writableFinished) gone.abort();
    });
    const deadline = AbortSignal.timeout(completionTimeoutMs(provider.settings));
    try {
      const answer = await provider.complete(request, AbortSignal.any([gone.signal, deadline]));
      const tokens = answer.usage ? { ...answer.usage, estimated: false } : completionUsage(request, answer.mode, answer.text.length);
      await this.ai.record(session.user.id, tokens, roomId).catch((error) => this.logger.warn(`AI usage not recorded: ${String(error)}`));
      const text = cleanCompletion(answer.text, input, { truncated: answer.truncated });
      // It would type a mark into the file, not the secret.
      return { text: text.includes(HIDDEN_PREFIX) ? "" : text };
    } catch (error) {
      if (gone.signal.aborted) return { text: "" };
      if (deadline.aborted) throw new GatewayTimeoutException("The AI took too long to suggest anything.");
      this.logger.warn(`AI completion failed in room ${roomId}: ${logDetail(error, provider.settings)}`);
      throw new BadGatewayException(describeAiError(error, provider.settings, false) ?? "The AI request failed. Try again.");
    }
  }
}
