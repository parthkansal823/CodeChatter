/**
 * Deletes rooms nobody has used for as long as their organisation set (Settings, Policies), after telling their owners two weeks before. Opening
 * a room is all it takes to keep it. Interviews are never deleted this way, nor rooms with automations, which work with nobody there.
 */
import type { ObjectStore } from "@codechatter/auth/s3";
import { roomBlobPrefix, UNUSED_ROOM_NOTICE_DAYS } from "@codechatter/contracts";
import { schema, type DbHandle } from "@codechatter/db";
import { Inject, Injectable, Logger } from "@nestjs/common";
import { and, eq, inArray, sql } from "drizzle-orm";

import { AuditService } from "../audit/audit.service.js";
import { DB, OBJECT_STORE } from "../infra/tokens.js";
import { NotificationsService } from "../notifications/notifications.service.js";
import { RoomsRepository } from "../rooms/rooms.repository.js";
import { RoomsService } from "../rooms/rooms.service.js";
import { RunnerClient } from "../runner/runner.client.js";
import { editedSince, lastUsed, time, unusedSince } from "./unused-rooms.js";

const DAY_MS = 86_400_000;
/** In one day for one organisation: the rest wait for tomorrow, so a mistake is noticed while most of them are still there. */
const MOST_A_DAY = 200;
const { rooms } = schema;

@Injectable()
export class UnusedRoomsService {
  private readonly logger = new Logger(UnusedRoomsService.name);

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly repository: RoomsRepository,
    private readonly roomsService: RoomsService,
    private readonly notifications: NotificationsService,
    private readonly runner: RunnerClient,
    private readonly audit: AuditService,
    @Inject(OBJECT_STORE) private readonly store: ObjectStore | null,
  ) {}

  /** `setAt`: when the policies were saved. A warning from before then was about another rule, or none, so it doesn't count. */
  async clean(orgId: string, days: number, setAt: Date, now: Date): Promise<{ warned: number; deleted: number }> {
    const ago = (count: number) => new Date(now.getTime() - count * DAY_MS);
    const warnedSinceUse = sql`(${rooms.deleteWarnedAt} is not null and ${rooms.deleteWarnedAt} >= ${lastUsed} and ${rooms.deleteWarnedAt} >= ${time(setAt)} and not ${editedSince(sql`${rooms.deleteWarnedAt}`)})`;

    const due = sql`(${unusedSince(orgId, ago(days))} and ${warnedSinceUse} and ${rooms.deleteWarnedAt} <= ${time(ago(UNUSED_ROOM_NOTICE_DAYS))})`;
    let deleted = 0;
    for (const room of await this.handle.db.select({ id: rooms.id, name: rooms.name }).from(rooms).where(due).limit(MOST_A_DAY)) {
      // All of it asked again as it's deleted: someone may have opened the room this second.
      if (!(await this.repository.deleteRoom(room.id, due))) continue;
      deleted += 1;
      // What fails here, the janitor (room-janitor.ts) finishes.
      await Promise.all([
        this.roomsService.accessChanged(room.id),
        this.runner.destroyRoom(room.id, { id: "retention", name: "Retention" }).catch(() => {}),
        this.store?.deletePrefix(roomBlobPrefix(room.id)).catch(() => 0),
      ]);
      await this.audit.record({ orgId, actorId: null, action: "room.delete", targetType: "room", targetId: room.id, data: { name: room.name, unusedDays: days } });
    }

    const warned = await this.handle.db
      .update(rooms)
      .set({ deleteWarnedAt: now, updatedAt: rooms.updatedAt })
      .where(and(unusedSince(orgId, ago(days - UNUSED_ROOM_NOTICE_DAYS)), sql`not ${warnedSinceUse}`))
      .returning({ id: rooms.id });
    for (const { id } of warned) {
      await this.tell(orgId, id, new Date(now.getTime() + UNUSED_ROOM_NOTICE_DAYS * DAY_MS)).catch(async (error: unknown) => {
        // Nobody was told, so it isn't warned: the two weeks start when someone has been.
        await this.handle.db.update(rooms).set({ deleteWarnedAt: null, updatedAt: rooms.updatedAt }).where(eq(rooms.id, id));
        this.logger.warn(`nobody told that room ${id} is unused: ${String(error)}`);
      });
    }
    return { warned: warned.length, deleted };
  }

  /** The room's owners, or the organisation's owners and admins when it has none left. */
  private async tell(orgId: string, roomId: string, on: Date): Promise<void> {
    const { member, roomMembers } = schema;
    const { db } = this.handle;
    let people = await db.select({ id: roomMembers.userId }).from(roomMembers).where(and(eq(roomMembers.roomId, roomId), eq(roomMembers.role, "owner"), eq(roomMembers.status, "active")));
    if (people.length === 0) people = await db.select({ id: member.userId }).from(member).where(and(eq(member.organizationId, orgId), inArray(member.role, ["owner", "admin"])));
    if (people.length === 0) throw new Error("the organisation has nobody to tell");
    await this.notifications.notify({ userIds: people.map(({ id }) => id), type: "room.unused", actorId: null, roomId, payload: { date: on.toISOString().slice(0, 10) } });
  }
}
