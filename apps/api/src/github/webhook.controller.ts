import { RoomCode } from "@codechatter/contracts";
import { BadRequestException, Body, Controller, Headers, HttpCode, Logger, NotFoundException, Param, Post, UnauthorizedException } from "@nestjs/common";

import { Public } from "../auth/public.decorator.js";
import { ZodPipe } from "../common/zod.pipe.js";
import { MessagesService } from "../messages/messages.service.js";
import { EventsGateway } from "../realtime/events.gateway.js";
import { SourceControlService } from "./source-control.service.js";
import { signatureOk, webhookMessage } from "./webhook-messages.js";

function read(body: Buffer): Parameters<typeof webhookMessage>[1] {
  try {
    const payload = JSON.parse(body.toString("utf8")) as unknown;
    if (payload && typeof payload === "object") return payload;
  } catch {}
  throw new BadRequestException("The delivery isn't JSON.");
}

/**
 * Where GitHub delivers a room's webhook (made from the Source Control view). No session:
 * a delivery counts only when it's signed with the room's secret and is about the room's
 * repository. What it says goes to the room's chat as a message from GitHub.
 */
@Controller("github/webhooks")
export class WebhookController {
  private readonly logger = new Logger(WebhookController.name);

  constructor(
    private readonly sourceControl: SourceControlService,
    private readonly messages: MessagesService,
    private readonly gateway: EventsGateway,
  ) {}

  @Public()
  @Post(":roomId")
  @HttpCode(204)
  async deliver(
    @Param("roomId", new ZodPipe(RoomCode)) roomId: string,
    @Headers("x-github-event") event: string | undefined,
    @Headers("x-hub-signature-256") signature: string | undefined,
    @Body() body: unknown,
  ): Promise<void> {
    const target = await this.sourceControl.webhookTarget(roomId);
    if (!target) throw new NotFoundException("This room doesn't take GitHub deliveries.");
    // The bytes as they came (main.ts): what isn't signed isn't worked through.
    if (!Buffer.isBuffer(body) || !signatureOk(target.secret, body, signature)) throw new UnauthorizedException("The delivery isn't signed with this room's secret.");
    const payload = read(body);
    // A webhook moved to another repository speaks for that one, not the room's.
    if (payload.repository?.full_name?.toLowerCase() !== target.repo.toLowerCase()) return;
    const text = webhookMessage(event ?? "", payload);
    if (!text) return;
    const message = await this.messages.post(roomId, "github", text);
    this.gateway.postToChat(roomId, message);
    this.logger.debug(`github ${event} → room ${roomId}`);
  }
}
