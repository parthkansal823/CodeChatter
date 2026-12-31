import type { AuthSession } from "@codechatter/auth";
import { can, HTTP_STREAM_TYPE, HTTP_STUDIO_LIMITS, HttpSendInput, LIVE_LIMITS, readSendFrame, RoomCode, SEND_FRAME_HEAD_BYTES } from "@codechatter/contracts";
import { BadRequestException, Body, Controller, ForbiddenException, HttpException, HttpStatus, Param, PayloadTooLargeException, Post, Req, Res, UnsupportedMediaTypeException } from "@nestjs/common";
import type { Request, Response } from "express";

import { CurrentSession } from "../auth/current-session.decorator.js";
import { readBody } from "../blobs/blobs.controller.js";
import { ZodPipe } from "../common/zod.pipe.js";
import { LiveSockets } from "../realtime/live-sockets.js";
import { RoomsService } from "../rooms/rooms.service.js";
import { eventLines, writeLines } from "./event-relay.js";
import { HttpStudioService } from "./http-studio.service.js";

type Sending = { input: HttpSendInput; body: Buffer | null };

const TOO_BIG = `API Studio sends up to ${HTTP_STUDIO_LIMITS.uploadBytes / 1024 / 1024} MB at once, files included.`;

@Controller("rooms/:roomId/http")
export class HttpStudioController {
  constructor(
    private readonly rooms: RoomsService,
    private readonly studio: HttpStudioService,
    private readonly live: LiveSockets,
  ) {}

  /**
   * Sends one API Studio request and returns the response (or why there
   * was none). Needs code.run: it reaches the room's sandbox and spends
   * server time on the person's behalf.
   */
  @Post("send")
  async send(
    @CurrentSession() session: AuthSession,
    @Param("roomId", new ZodPipe(RoomCode)) roomId: string,
    @Body(new ZodPipe(HttpSendInput)) input: HttpSendInput,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    await this.answer(session, roomId, req, res, async () => {
      const body = input.body === null ? null : Buffer.from(input.body, "utf8");
      if (body && body.length > HTTP_STUDIO_LIMITS.requestBodyBytes) throw new BadRequestException("The request body is over 512 KB.");
      return { input, body };
    });
  }

  /**
   * The same for a form with files: the request and then its body's bytes, as one frame (readSendFrame). Nothing of it is read before the person's
   * right to send has been checked. Its type isn't one a page elsewhere could post without asking first.
   */
  @Post("send-files")
  async sendFiles(@CurrentSession() session: AuthSession, @Param("roomId", new ZodPipe(RoomCode)) roomId: string, @Req() req: Request, @Res() res: Response): Promise<void> {
    let release: (() => void) | null = null;
    try {
      await this.answer(session, roomId, req, res, async () => {
        if (!req.is("application/octet-stream")) throw new UnsupportedMediaTypeException("Send the request and its body as application/octet-stream.");
        release = await this.studio.holdUpload(session.user.id);
        if (!release) throw new HttpException(`You're sending ${HTTP_STUDIO_LIMITS.uploadsAtOnce} forms already. Wait for one to finish and send again.`, HttpStatus.TOO_MANY_REQUESTS);
        const { bytes } = await readBody(req, 4 + SEND_FRAME_HEAD_BYTES + HTTP_STUDIO_LIMITS.uploadBytes).catch((error: unknown) => {
          throw error instanceof PayloadTooLargeException ? new PayloadTooLargeException(TOO_BIG) : error;
        });
        const frame = readSendFrame(bytes);
        if (!frame) throw new BadRequestException("That isn't a request with its body.");
        const body = bytes.subarray(frame.bodyAt);
        if (body.length > HTTP_STUDIO_LIMITS.uploadBytes) throw new PayloadTooLargeException(TOO_BIG);
        return { input: new ZodPipe(HttpSendInput).transform(frame.input), body };
      });
    } finally {
      (release as (() => void) | null)?.();
    }
  }

  /** Checks they may, sends what `read` gives, and answers. It all ends when they go, sign out, or may no longer run things here. */
  private async answer(session: AuthSession, roomId: string, req: Request, res: Response, read: () => Promise<Sending>): Promise<void> {
    const user = { id: session.user.id, name: session.user.name };
    const over = new AbortController();
    res.on("close", () => over.abort("you"));
    if (res.destroyed) over.abort("you");
    // Watched from before the check, so a change of rights right after it is heard too.
    const unwatch = this.live.watch(roomId, user.id, (role) => can(role, "code.run"), () => over.abort("access"), session.session.id);
    try {
      await this.rooms.require(roomId, user.id, "code.run");
      const limit = await this.studio.allow(user.id);
      if (!limit.allowed) {
        res.setHeader("Retry-After", String(limit.retryAfterSeconds));
        throw new HttpException(limit.message, HttpStatus.TOO_MANY_REQUESTS);
      }
      const { input, body } = await read();
      const sent = await this.studio.send(roomId, user, input, body, { signal: over.signal, live: !!req.headers.accept?.includes(HTTP_STREAM_TYPE) });
      if ("live" in sent) {
        try {
          await writeLines(res, sent.head, eventLines(sent.live, { limits: { ms: LIVE_LIMITS.ms, bytes: LIVE_LIMITS.eventBytes }, signal: over.signal, started: sent.started }));
        } finally {
          sent.release();
        }
      } else if (over.signal.reason === "access") throw new ForbiddenException("You don't have access to do that in this room.");
      else res.status(200).json(sent);
    } finally {
      unwatch();
    }
  }
}
