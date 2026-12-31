/**
 * The API's side of what a room's sandbox asks for itself, through the runner (its token says which room; no session):
 * - room events the runner sees for automations: how a pipeline's run ended (pipelines.ts there), and commits made in the sandbox, read from its git's reflog by the agent (sandbox/agent/src/git-log.ts),
 *   queued like the rest (room-activity.ts);
 * - a message in the room's chat from a flow's "Post to the room's chat" step (sandbox/image/automation/builtins.mjs), which reaches here through the
 *   agent's gateway door and the runner (apps/runner/src/gateway.ts). It's marked as the automations', never as a person's;
 * - whether what an automation's AI agent is about to read is written to steer an AI (sandbox/image/automation/ai-agent.mjs), the same way.
 */
import { verifyServiceToken } from "@codechatter/auth/service-token";
import { PIPELINE_TRIGGERS, PipelinePath, RoomCode, steeringIn, type GitEventData, type PipelineEventData, type RoomEventPerson, type Steered } from "@codechatter/contracts";
import { BadRequestException, Body, Controller, ForbiddenException, HttpCode, HttpException, HttpStatus, Inject, NotFoundException, Post, Req, UnauthorizedException } from "@nestjs/common";
import type { Request } from "express";
import type { Redis } from "ioredis";
import { z } from "zod";

import { RateLimiter } from "../ai/rate-limit.js";
import { Public } from "../auth/public.decorator.js";
import type { Env } from "../config/env.js";
import { ENV, VALKEY } from "../infra/tokens.js";
import { MessagesService } from "../messages/messages.service.js";
import { NotificationsService } from "../notifications/notifications.service.js";
import { EventsGateway } from "../realtime/events.gateway.js";
import { RoomsRepository } from "../rooms/rooms.repository.js";
import { RoomWatchService } from "../security/room-watch.service.js";
import { queueRoomEvent } from "./room-activity.js";

const Sha = z.string().regex(/^[0-9a-f]{40,64}$/);
const SandboxCommits = z.object({
  event: z.literal("git.commit"),
  branch: z.string().max(250).nullable(),
  commits: z
    .array(
      z.object({
        commit: Sha,
        parent: Sha.nullable(),
        kind: z.enum(["commit", "initial", "amend", "merge", "cherry-pick", "revert"]),
        message: z.string().max(2000),
        author: z.object({ name: z.string().max(200), email: z.string().max(320) }),
        at: z.iso.datetime(),
      }),
    )
    .min(1)
    .max(20),
});
const PipelineEnd = z.object({
  event: z.literal("pipeline.finished"),
  id: z.string().max(64),
  path: PipelinePath,
  name: z.string().max(80),
  state: z.enum(["succeeded", "warned", "failed", "stopped", "lost"]),
  failed: z.boolean(),
  message: z.string().max(2000).nullable(),
  trigger: z.enum(PIPELINE_TRIGGERS),
  startedBy: z.string().max(80).nullable(),
  durationMs: z.number().int().min(0),
});
const RunnerEvent = z.discriminatedUnion("event", [SandboxCommits, PipelineEnd]);
const ChatPost = z.object({ text: z.string().trim().min(1, "Say something to post.").max(4000, "A message is up to 4,000 characters.") });
/** `where`: a file's path, or in words. A task is up to 100,000 characters. */
const ToLookAt = z.object({ texts: z.array(z.object({ where: z.string().trim().min(1).max(300), text: z.string().max(120_000), file: z.boolean().default(false) })).min(1).max(5) });

@Public()
@Controller("internal/automations")
export class RoomEventsController {
  /** A room's code can't flood its chat: 20 messages a minute. */
  private readonly chatLimiter: RateLimiter;
  /** Nor people's notifications: past 30 messages an hour that name someone, they're only in the chat. */
  private readonly mentionLimiter: RateLimiter;
  /** An agent asks once for each thing it reads, 25 rounds long at most. */
  private readonly lookLimiter: RateLimiter;

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(VALKEY) private readonly redis: Redis,
    private readonly rooms: RoomsRepository,
    private readonly messages: MessagesService,
    private readonly gateway: EventsGateway,
    private readonly watch: RoomWatchService,
    private readonly notifications: NotificationsService,
  ) {
    this.chatLimiter = new RateLimiter(redis, { limit: 20, windowSeconds: 60, prefix: "automations:chat-post" });
    this.mentionLimiter = new RateLimiter(redis, { limit: 30, windowSeconds: 3600, prefix: "automations:chat-mention" });
    this.lookLimiter = new RateLimiter(redis, { limit: 600, windowSeconds: 60, prefix: "automations:steering" });
  }

  /** Which room asked: the runner's token says, never anything the sandbox sent. */
  private roomOf(req: Request): string {
    const claims = verifyServiceToken(this.env.SERVICE_SECRET, req.headers.authorization?.replace(/^Bearer /, ""), "api");
    if (!claims) throw new UnauthorizedException("This address is only for CodeChatter's own services.");
    const room = RoomCode.safeParse(claims.sub);
    if (!room.success) throw new BadRequestException("That isn't a room.");
    return room.data;
  }

  @Post("chat")
  async chat(@Req() req: Request, @Body() body: unknown): Promise<{ id: string; createdAt: string }> {
    const roomId = this.roomOf(req);
    const input = ChatPost.safeParse(body);
    if (!input.success) throw new BadRequestException(input.error.issues[0]?.message ?? "Say something to post.");
    const room = await this.rooms.findById(roomId);
    if (!room) throw new NotFoundException("This room doesn't exist any more.");
    if (room.kind === "interview") throw new ForbiddenException("Automations can't post in an interview's chat.");
    const decision = await this.chatLimiter.hit(roomId);
    if (!decision.allowed) throw new HttpException(`This room's automations have posted 20 messages in a minute. Try again in ${decision.retryAfterSeconds} seconds.`, HttpStatus.TOO_MANY_REQUESTS);
    const message = await this.messages.post(roomId, "automation", input.data.text);
    this.watch.chatLater(roomId, null, input.data.text);
    this.gateway.postToChat(roomId, message);
    if (input.data.text.includes("@") && (await this.mentionLimiter.hit(roomId)).allowed) this.notifications.mentionsLater(roomId, "An automation", input.data.text);
    return { id: message.id, createdAt: message.createdAt };
  }

  @Post("steering")
  @HttpCode(200)
  async steering(@Req() req: Request, @Body() body: unknown): Promise<{ places: Steered[] }> {
    const roomId = this.roomOf(req);
    const input = ToLookAt.safeParse(body);
    if (!input.success) throw new BadRequestException("Send the texts to look at, each with where it's from.");
    if (!(await this.rooms.findById(roomId))) throw new NotFoundException("This room doesn't exist any more.");
    const decision = await this.lookLimiter.hit(roomId);
    if (!decision.allowed) throw new HttpException(`This room's agents have read too much in a minute. Try again in ${decision.retryAfterSeconds} seconds.`, HttpStatus.TOO_MANY_REQUESTS);
    const places = input.data.texts.flatMap(({ where, text, file }): Steered[] => {
      const found = steeringIn(text, file ? where : "");
      return found ? [{ ...found, where, file }] : [];
    });
    await this.watch.steered(roomId, null, places);
    return { places };
  }

  @Post("events")
  @HttpCode(204)
  async event(@Req() req: Request, @Body() body: unknown): Promise<void> {
    const claims = verifyServiceToken(this.env.SERVICE_SECRET, req.headers.authorization?.replace(/^Bearer /, ""), "api");
    if (!claims) throw new UnauthorizedException("This address is only for CodeChatter's own services.");
    const room = RoomCode.safeParse(claims.sub);
    const input = RunnerEvent.safeParse(body);
    if (!room.success || !input.success) throw new BadRequestException("That isn't a room event.");
    if (input.data.event === "pipeline.finished") {
      const { event, ...run } = input.data;
      return queueRoomEvent(this.redis, { room: room.data, event, at: Date.now(), by: [{ id: null, name: run.startedBy ?? "The room" }], data: run satisfies PipelineEventData });
    }
    // Who git says made them: a name and an email, not an account.
    const by: RoomEventPerson[] = [...new Set(input.data.commits.map((each) => each.author.name || each.author.email))].map((name) => ({ id: null, name }));
    const data: GitEventData = { branch: input.data.branch, commits: input.data.commits };
    await queueRoomEvent(this.redis, { room: room.data, event: "git.commit", at: Date.now(), by, data });
  }
}
