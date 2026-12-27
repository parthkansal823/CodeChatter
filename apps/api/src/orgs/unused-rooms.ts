/** Which rooms are unused, as conditions on the rooms table: for deleting them (unused-rooms.service.ts) and for saying how many there are (org-policies.service.ts). */
import { schema } from "@codechatter/db";
import { sql, type SQL } from "drizzle-orm";

const { rooms, docUpdates } = schema;

/** The last time anyone had it open or wrote in its chat. */
export const lastUsed = sql`greatest(${rooms.lastOpenedAt}, ${rooms.lastActiveAt})`;
export const time = (at: Date) => sql`${at.toISOString()}::timestamptz`;
/** Edits come from open rooms, so this only matters if a visit went unrecorded; it's asked anyway, as a deleted room can't be brought back. */
export const editedSince = (at: SQL) => sql`exists (select 1 from ${docUpdates} where ${docUpdates.docName} = 'room:' || ${rooms.id} || ':files' and ${docUpdates.ts} > ${at})`;

/** Rooms of this organisation that nobody has used since then, and that may be deleted for it. */
export const unusedSince = (orgId: string, since: Date): SQL => sql`(${rooms.orgId} = ${orgId} and ${rooms.kind} = 'workspace' and ${lastUsed} < ${time(since)} and not ${editedSince(time(since))}
  and coalesce(${rooms.settings} -> 'automationTriggers', '{}'::jsonb) in ('{}'::jsonb, '[]'::jsonb, 'null'::jsonb)
  and coalesce(${rooms.settings} -> 'automationWaits', '{}'::jsonb) in ('{}'::jsonb, '[]'::jsonb, 'null'::jsonb)
  and coalesce(${rooms.settings} -> 'pipelineStarts', '{}'::jsonb) in ('{}'::jsonb, '[]'::jsonb, 'null'::jsonb))`;
