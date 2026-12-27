/**
 * A room's binary files for the runner, which copies them into sandboxes and brings back the ones programs make (apps/runner/src/stored-files.ts).
 * It has neither the object store nor the key its files are sealed with. Each call has a token for one room's files, and nothing else opens this.
 */
import { verifyServiceToken } from "@codechatter/auth/service-token";
import { blobKey, RoomCode, roomFilesSubject, SANDBOX_BLOB_MAX_BYTES } from "@codechatter/contracts";
import { BadRequestException, Controller, Get, HttpCode, Inject, NotFoundException, NotImplementedException, Param, Put, Req, Res, UnauthorizedException } from "@nestjs/common";
import type { Request, Response } from "express";

import { Public } from "../auth/public.decorator.js";
import { ZodPipe } from "../common/zod.pipe.js";
import type { Env } from "../config/env.js";
import { ENV, ROOM_FILES } from "../infra/tokens.js";
import { MediaType, readBody, Sha256 } from "./blobs.controller.js";
import type { RoomFiles } from "./room-files.js";

@Public()
@Controller("internal/rooms/:roomId/files")
export class RunnerFilesController {
  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(ROOM_FILES) private readonly files: RoomFiles | null,
  ) {}

  @Get(":sha256")
  async read(@Req() request: Request, @Res() response: Response, @Param("roomId", new ZodPipe(RoomCode)) roomId: string, @Param("sha256", new ZodPipe(Sha256)) sha256: string): Promise<void> {
    const object = await this.for(request, roomId).get(blobKey(roomId, sha256));
    if (!object) throw new NotFoundException("That file's bytes aren't in this room.");
    response.status(200).set({ "Content-Type": "application/octet-stream", "Cache-Control": "no-store" }).end(object.body);
  }

  @Put(":sha256")
  @HttpCode(204)
  async write(@Req() request: Request, @Param("roomId", new ZodPipe(RoomCode)) roomId: string, @Param("sha256", new ZodPipe(Sha256)) sha256: string): Promise<void> {
    const files = this.for(request, roomId);
    const { bytes, sha256: actual } = await readBody(request, SANDBOX_BLOB_MAX_BYTES);
    if (actual !== sha256) throw new BadRequestException("Those bytes aren't that file's.");
    const type = String(request.headers["x-file-type"] ?? "");
    const key = blobKey(roomId, sha256);
    if (!(await files.has(key))) await files.put(key, bytes, MediaType.test(type) ? type : "application/octet-stream");
  }

  private for(request: Request, roomId: string): RoomFiles {
    const claims = verifyServiceToken(this.env.SERVICE_SECRET, request.headers.authorization?.replace(/^Bearer /, ""), "api");
    if (claims?.sub !== roomFilesSubject(roomId)) throw new UnauthorizedException("This address is only for CodeChatter's own services.");
    if (!this.files) throw new NotImplementedException("Binary files aren't set up on this server.");
    return this.files;
  }
}
