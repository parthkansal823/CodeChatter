/** An organisation's rules for its rooms: read by whatever decides rights, and changed by its owners and admins. */
import { AI_BUDGET_SPENT, AI_OFF_BY_POLICY, DEFAULT_ORG_POLICY, policyNeedsPerson, policyRefusal, readOrgPolicy, SANDBOX_HOURS_SPENT, UNUSED_ROOM_CHOICES, type OrgPolicy, type OrgPolicyEffect, type OrgPolicyView } from "@codechatter/contracts";
import { orgPersonFacts, schema, storedOrgPolicy, type DbHandle } from "@codechatter/db";
import { ForbiddenException, Inject, Injectable } from "@nestjs/common";
import { eq, inArray, sql } from "drizzle-orm";

import { DB } from "../infra/tokens.js";
import { OrgUsageService } from "./org-usage.service.js";
import { unusedSince } from "./unused-rooms.js";

@Injectable()
export class OrgPoliciesService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly usage: OrgUsageService,
  ) {}

  async of(orgId: string): Promise<OrgPolicy> {
    return readOrgPolicy(await storedOrgPolicy(this.handle.db, orgId));
  }

  /** Why the AI can't be asked in a room of this organisation now, or null: it's off, or the month's budget is spent. */
  async aiRefusal(orgId: string): Promise<{ status: 403 | 429; message: string } | null> {
    const policy = await this.of(orgId);
    if (!policy.ai) return { status: 403, message: AI_OFF_BY_POLICY };
    // An answer under way isn't cut off when it goes over, so a month can end a little past its budget.
    if (policy.aiMonthlyTokens !== null && (await this.usage.aiTokensThisMonth(orgId)) >= policy.aiMonthlyTokens) return { status: 429, message: AI_BUDGET_SPENT };
    return null;
  }

  /**
   * Why this room's sandbox can't start now, or null: its organisation's hours for the month are used up. What's up already carries on until
   * it's idle, so nobody's work stops half way. An interview always starts, as its candidate can't wait for next month; its hours still count.
   */
  async sandboxRefusal(roomId: string): Promise<string | null> {
    const [room] = await this.handle.db.select({ orgId: schema.rooms.orgId, kind: schema.rooms.kind }).from(schema.rooms).where(eq(schema.rooms.id, roomId)).limit(1);
    if (!room || room.kind === "interview") return null;
    const hours = (await this.of(room.orgId)).sandboxMonthlyHours;
    if (hours === null || (await this.usage.sandboxSecondsThisMonth(room.orgId)) < hours * 3600) return null;
    return SANDBOX_HOURS_SPENT;
  }

  /** Those that have set one. */
  async ofMany(orgIds: string[]): Promise<Map<string, OrgPolicy>> {
    if (orgIds.length === 0) return new Map();
    const { orgPolicies } = schema;
    const rows = await this.handle.db.select({ orgId: orgPolicies.orgId, policy: orgPolicies.policy }).from(orgPolicies).where(inArray(orgPolicies.orgId, [...new Set(orgIds)]));
    return new Map(rows.map((row) => [row.orgId, readOrgPolicy(row.policy)]));
  }

  /** Refuse someone the rules keep out of this room, saying which rule it is. */
  async check(policy: OrgPolicy, room: { orgId: string; kind: "workspace" | "interview" }, userId: string): Promise<void> {
    if (!policyNeedsPerson(policy)) return;
    const refusal = policyRefusal(policy, await orgPersonFacts(this.handle.db, room.orgId, userId), room.kind);
    if (refusal) throw new ForbiddenException({ message: refusal.message, code: refusal.code });
  }

  async view(orgId: string): Promise<OrgPolicyView> {
    const { orgPolicies, user } = schema;
    const [[row], effect] = await Promise.all([
      this.handle.db.select({ policy: orgPolicies.policy, updatedAt: orgPolicies.updatedAt, by: user.name }).from(orgPolicies).leftJoin(user, eq(orgPolicies.updatedBy, user.id)).where(eq(orgPolicies.orgId, orgId)).limit(1),
      this.effect(orgId),
    ]);
    return { policy: row ? readOrgPolicy(row.policy) : DEFAULT_ORG_POLICY, updatedBy: row?.by ?? null, updatedAt: row?.updatedAt.toISOString() ?? null, effect };
  }

  async save(orgId: string, userId: string, policy: OrgPolicy): Promise<void> {
    const values = { policy, updatedBy: userId, updatedAt: new Date() };
    await this.handle.db.insert(schema.orgPolicies).values({ orgId, ...values }).onConflictDoUpdate({ target: schema.orgPolicies.orgId, set: values });
  }

  /** Its rooms, with the settings that say what their automations reach. */
  rooms(orgId: string): Promise<Array<{ id: string; settings: Record<string, unknown> }>> {
    return this.handle.db.select({ id: schema.rooms.id, settings: schema.rooms.settings }).from(schema.rooms).where(eq(schema.rooms.orgId, orgId));
  }

  private async effect(orgId: string): Promise<OrgPolicyEffect> {
    const [row] = await this.handle.db.execute<{ without: number; public: number; guests: number }>(sql`
      select
        (select count(*)::int from member m join "user" u on u.id = m.user_id where m.organization_id = ${orgId} and u.two_factor_enabled is not true) as without,
        (select count(*)::int from rooms r where r.org_id = ${orgId} and r.visibility = 'public' and r.archived_at is null) as public,
        (select count(distinct rm.user_id)::int from room_members rm join rooms r on r.id = rm.room_id
          where r.org_id = ${orgId} and r.kind = 'workspace' and r.archived_at is null and rm.status = 'active'
            and not exists (select 1 from member m where m.organization_id = ${orgId} and m.user_id = rm.user_id)) as guests`);
    const unused = await Promise.all(UNUSED_ROOM_CHOICES.map(async (days) => [days, await this.handle.db.$count(schema.rooms, unusedSince(orgId, new Date(Date.now() - days * 86_400_000)))] as const));
    return { membersWithoutTwoFactor: row?.without ?? 0, publicRooms: row?.public ?? 0, guests: row?.guests ?? 0, unusedRooms: Object.fromEntries(unused) };
  }
}
