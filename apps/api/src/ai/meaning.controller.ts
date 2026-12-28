import type { AuthSession } from "@codechatter/auth";
import { can, MeaningInput, NearestInput, RoomCode, type MeaningProgress, type NearestResult, type RoomAction } from "@codechatter/contracts";
import { Body, ConflictException, Controller, ForbiddenException, HttpCode, Param, Post, ServiceUnavailableException } from "@nestjs/common";

import { CurrentSession } from "../auth/current-session.decorator.js";
import { ZodPipe } from "../common/zod.pipe.js";
import { RoomsService } from "../rooms/rooms.service.js";
import { RunnerClient } from "../runner/runner.client.js";
import { AiService } from "./ai.service.js";

/**
 * Finding a PostgreSQL table's rows by meaning (apps/runner/src/meaning.ts). The room's AI reads the text, so it needs the right to use that as well as
 * the one its database asks for: Run rights to search, terminal rights to add the column. An interview isn't the place for it.
 */
@Controller("rooms/:roomId/databases/postgres")
export class MeaningController {
  constructor(
    private readonly rooms: RoomsService,
    private readonly ai: AiService,
    private readonly runner: RunnerClient,
  ) {}

  @Post("nearest")
  @HttpCode(200)
  async nearest(@CurrentSession() session: AuthSession, @Param("roomId", new ZodPipe(RoomCode)) roomId: string, @Body(new ZodPipe(NearestInput)) input: NearestInput): Promise<NearestResult> {
    const model = await this.model(session, roomId, "code.run");
    return this.runner.databaseTool<NearestResult>(roomId, session.user, "postgres", "nearest", { ...input, model });
  }

  /** One round: the page asks again until none are left. */
  @Post("meaning")
  @HttpCode(200)
  async meaning(@CurrentSession() session: AuthSession, @Param("roomId", new ZodPipe(RoomCode)) roomId: string, @Body(new ZodPipe(MeaningInput)) input: MeaningInput): Promise<MeaningProgress> {
    const model = await this.model(session, roomId, "terminal.open");
    return this.runner.databaseTool<MeaningProgress>(roomId, session.user, "postgres", "meaning", { ...input, model });
  }

  /** The model that reads the text here, if this person may use it in this room. */
  private async model(session: AuthSession, roomId: string, action: RoomAction): Promise<string> {
    const { room, role } = await this.rooms.require(roomId, session.user.id, action);
    if (!can(role, "room.chat") || room.kind === "interview") throw new ForbiddenException("You can't use the AI in this room.");
    await this.rooms.requireAi(room);
    const ai = await this.ai.forOrg(room.orgId);
    if (!ai.provider) throw new ServiceUnavailableException(ai.setup.problem ?? "AI isn't set up on this server.");
    const { embedding } = await this.ai.promptModels(ai);
    if (!embedding) throw new ConflictException("This server has no model for embeddings, which searching by meaning needs. Whoever runs it can set AI_EMBEDDING_MODEL.");
    return embedding;
  }
}
