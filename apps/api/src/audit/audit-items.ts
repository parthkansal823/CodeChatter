/** Audit events with who did them and which room they were about, newest first: the audit log's page, its CSV, and an organisation's export. */
import type { AuditEventItem } from "@codechatter/contracts";
import { schema, type Db } from "@codechatter/db";
import { and, desc, eq, type SQL } from "drizzle-orm";

export async function auditItems(db: Db, orgId: string, where: Array<SQL | undefined>, limit: number): Promise<AuditEventItem[]> {
  const { auditEvents, user, rooms } = schema;
  const rows = await db.select({
    id: auditEvents.id,
    at: auditEvents.createdAt,
    actor: { id: user.id, name: user.name, email: user.email },
    action: auditEvents.action,
    targetType: auditEvents.targetType,
    targetId: auditEvents.targetId,
    room: { id: rooms.id, name: rooms.name },
    data: auditEvents.data,
    ip: auditEvents.ip,
    userAgent: auditEvents.userAgent,
  }).from(auditEvents)
    .leftJoin(user, eq(auditEvents.actorId, user.id))
    .leftJoin(rooms, and(eq(auditEvents.targetType, "room"), eq(auditEvents.targetId, rooms.id), eq(rooms.orgId, orgId)))
    .where(and(eq(auditEvents.orgId, orgId), ...where))
    .orderBy(desc(auditEvents.id))
    .limit(limit);
  return rows.map((row) => ({
    ...row,
    at: row.at.toISOString(),
    // Create/delete events retain the name even after the room itself has gone.
    room: row.room ?? (row.targetType === "room" && row.targetId && /^[A-Z0-9]{6}$/.test(row.targetId) && typeof row.data?.name === "string"
      ? { id: row.targetId, name: row.data.name }
      : null),
  }));
}
