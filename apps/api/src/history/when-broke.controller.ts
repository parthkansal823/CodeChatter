import type { AuthSession } from "@codechatter/auth";
import { RoomCode, WHEN_BROKE_LIMITS, WhenBrokeInput } from "@codechatter/contracts";
import { plainLength, schema, type DbHandle } from "@codechatter/db";
import { Body, ConflictException, Controller, ForbiddenException, Inject, Logger, NotFoundException, Param, Post, Res } from "@nestjs/common";
import { and, asc, eq, gt, inArray, sql } from "drizzle-orm";
import type { Response } from "express";

import { CurrentSession } from "../auth/current-session.decorator.js";
import { whenGone } from "../common/when-gone.js";
import { ZodPipe } from "../common/zod.pipe.js";
import { DB } from "../infra/tokens.js";
import { OrgUsageService } from "../orgs/org-usage.service.js";
import { RoomsService } from "../rooms/rooms.service.js";
import { RunnerClient } from "../runner/runner.client.js";

/**
 * "When did it break?" (web: history/when-broke-dialog.tsx): hands the runner the room's saved
 * edits, which tries the versions they make, and streams back how it's going and the answer.
 */
@Controller()
export class WhenBrokeController {
  private readonly logger = new Logger(WhenBrokeController.name);

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly rooms: RoomsService,
    private readonly runner: RunnerClient,
    private readonly usage: OrgUsageService,
  ) {}

  @Post("rooms/:roomId/when-broke")
  async search(
    @CurrentSession() session: AuthSession,
    @Param("roomId", new ZodPipe(RoomCode)) roomId: string,
    @Body(new ZodPipe(WhenBrokeInput)) input: WhenBrokeInput,
    @Res() res: Response,
  ): Promise<void> {
    const { role } = await this.rooms.require(roomId, session.user.id, "code.run");
    // The interviewer's own edits (preparing the room, their notes in the code) are in there too.
    if (role === "candidate") throw new ForbiddenException("This isn't open to candidates.");
    const history = await this.history(roomId, input.since ?? null);

    const gone = whenGone(res);
    const started = Date.now();
    const upstream = await this.runner.whenBroke(roomId, session.user, { command: input.command, file: input.file, timeoutSeconds: input.timeoutSeconds, ...history }, gone.signal);
    res.status(200).setHeader("content-type", "application/x-ndjson").setHeader("cache-control", "no-store");
    res.flushHeaders();
    try {
      for await (const chunk of upstream) res.write(chunk);
    } catch (error) {
      if (!gone.signal.aborted) {
        this.logger.warn(`when-broke ${roomId}: ${String(error)}`);
        res.write(`${JSON.stringify({ type: "error", message: "The search stopped answering. Try again." })}\n`);
      }
    }
    res.end();
    void this.usage.add(roomId, session.user.id, "tests", { ms: Date.now() - started });
  }

  /** Where to start (a checkpoint, or nothing) and every edit since. */
  private async history(roomId: string, since: string | null) {
    const { db, vault } = this.handle;
    const { checkpoints, docUpdates, user } = schema;
    const docName = `room:${roomId}:files`;
    const [base] = since
      ? await db.select({ state: checkpoints.state, seq: checkpoints.seq, at: checkpoints.createdAt }).from(checkpoints).where(and(eq(checkpoints.id, since), eq(checkpoints.roomId, roomId), eq(checkpoints.docName, docName)))
      : [];
    if (since && !base) throw new NotFoundException("That checkpoint isn't in this room (it may have been deleted).");
    const after = and(eq(docUpdates.docName, docName), gt(docUpdates.seq, base?.seq ?? 0));
    const start = base && vault.openBytes("checkpoint", roomId, base.state);
    // Asked first, so a long history is never read only to be refused.
    const [size] = await db.select({ edits: sql<number>`count(*)::int`, bytes: sql<string>`coalesce(sum(${plainLength(docUpdates.update)}), 0)` }).from(docUpdates).where(after);
    if ((size?.edits ?? 0) > WHEN_BROKE_LIMITS.edits || Number(size?.bytes ?? 0) + (start?.length ?? 0) > WHEN_BROKE_LIMITS.bytes)
      throw new ConflictException("That's too much history to look through at once. Pick a later checkpoint to start from.");
    const rows = await db.select({ seq: docUpdates.seq, ts: docUpdates.ts, userId: docUpdates.userId, update: docUpdates.update }).from(docUpdates).where(after).orderBy(asc(docUpdates.seq)).limit(WHEN_BROKE_LIMITS.edits);
    const ids = [...new Set(rows.flatMap((row) => row.userId ?? []))];
    const people = ids.length ? await db.select({ id: user.id, name: user.name }).from(user).where(inArray(user.id, ids)) : [];
    return {
      base: start ? Buffer.from(start).toString("base64") : null,
      baseAt: base ? base.at.getTime() : null,
      edits: rows.map((row) => ({ seq: row.seq, at: row.ts.getTime(), userId: row.userId, update: Buffer.from(vault.openBytes("doc", docName, row.update)).toString("base64") })),
      names: Object.fromEntries(people.map((person) => [person.id, person.name])),
    };
  }
}
