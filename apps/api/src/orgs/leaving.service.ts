/**
 * Someone left an organisation, or was taken out of it. They're out of its rooms already (auth: membership.ts); this closes what they have open there,
 * tells whoever runs those rooms now, and writes it down.
 */
import type { Left } from "@codechatter/auth";
import { schema, type DbHandle } from "@codechatter/db";
import { Inject, Injectable, Logger } from "@nestjs/common";
import { eq } from "drizzle-orm";

import { AuditService } from "../audit/audit.service.js";
import { AuthEvents } from "../auth/auth-events.js";
import { DB } from "../infra/tokens.js";
import { NotificationsService } from "../notifications/notifications.service.js";
import { EventsGateway } from "../realtime/events.gateway.js";
import { terminalSessionPrefix } from "../realtime/terminal.proxy.js";
import { RoomsService } from "../rooms/rooms.service.js";
import { RunnerClient } from "../runner/runner.client.js";

@Injectable()
export class LeavingService {
  private readonly logger = new Logger(LeavingService.name);

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly rooms: RoomsService,
    private readonly events: EventsGateway,
    private readonly runner: RunnerClient,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
    auth: AuthEvents,
  ) {
    auth.left = (left) => this.left(left);
    auth.removed = ({ orgId, userId, by }) =>
      this.audit.record({ orgId, actorId: by, action: by === userId ? "org.member.leave" : "org.member.remove", targetType: "user", targetId: userId });
  }

  async left({ orgId, userId, rooms, handed }: Left): Promise<void> {
    if (!rooms.length) return;
    const { db } = this.handle;
    // What they had open first, and nothing below keeps that from happening.
    await Promise.all(rooms.map((id) => this.rooms.accessChanged(id, userId)));
    for (const id of rooms) this.events.peopleChanged(id);
    const [[person], [org]] = await Promise.all([
      db.select({ name: schema.user.name }).from(schema.user).where(eq(schema.user.id, userId)).limit(1),
      db.select({ name: schema.organization.name }).from(schema.organization).where(eq(schema.organization.id, orgId)).limit(1),
    ]);
    const quietly = (what: string) => (error: unknown) => void this.logger.warn(`${what}: ${String(error)}`);
    // Not waited for: a runner that's away answers only after a while. Nobody can reach the shells now anyway.
    for (const id of rooms) void this.runner.closeTerminals(id, { id: userId, name: person?.name ?? "" }, terminalSessionPrefix(userId)).catch(quietly("closing terminals"));
    if (!handed) return;
    await this.notifications
      .notify({ userIds: [handed.to], type: "room.handed", actorId: userId, roomId: handed.rooms[0]!, payload: { rooms: handed.rooms.length, ...(org && { organisation: org.name }) } })
      .catch(quietly("telling the new owner"));
    for (const id of handed.rooms) await this.audit.record({ orgId, actorId: handed.to, action: "room.handed", targetType: "room", targetId: id, data: { from: userId } });
  }
}
