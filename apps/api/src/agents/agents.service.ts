/** The tokens that let a person's own agents in (contracts: agent-access.ts): made, listed, revoked, and checked on every call. */
import { createHash, randomBytes } from "node:crypto";

import { ssoLapsed, type AuthSession } from "@codechatter/auth";
import { AGENT_LIMITS, AGENT_TOKEN_PREFIX, type AgentAccess, type AgentTokenView, type CreateAgentToken, type CreatedAgentToken } from "@codechatter/contracts";
import { schema, type DbHandle } from "@codechatter/db";
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { and, asc, count, eq, gt, isNull, lt, or, sql } from "drizzle-orm";

import { isBanned } from "../admin/admin-policy.js";
import { GUEST_DOMAIN } from "../demo/guest-domain.js";
import { DB } from "../infra/tokens.js";
import { RoomsService } from "../rooms/rooms.service.js";

export type Agent = { id: string; name: string; access: AgentAccess; rooms: string[] | null; user: { id: string; name: string } };

const DAY = 24 * 3600_000;
const TOKEN = new RegExp(`^${AGENT_TOKEN_PREFIX}[A-Za-z0-9_-]{43}$`);
const hashOf = (token: string) => createHash("sha256").update(token).digest("hex");
const { agentTokens, user } = schema;

const view = (row: typeof agentTokens.$inferSelect): AgentTokenView => ({
  id: row.id,
  name: row.name,
  access: row.access,
  rooms: row.rooms,
  createdAt: row.createdAt.toISOString(),
  expiresAt: row.expiresAt.toISOString(),
  lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
});

@Injectable()
export class AgentsService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly rooms: RoomsService,
  ) {}

  async list(userId: string): Promise<AgentTokenView[]> {
    return (await this.handle.db.select().from(agentTokens).where(eq(agentTokens.userId, userId)).orderBy(asc(agentTokens.id))).map(view);
  }

  async create(person: AuthSession["user"], input: CreateAgentToken): Promise<CreatedAgentToken> {
    if (person.email.endsWith(`@${GUEST_DOMAIN}`)) throw new ForbiddenException("Guests can't connect agents. Sign up to connect yours.");
    if (input.rooms) {
      const mine = new Set((await this.rooms.list(person.id)).filter((room) => room.kind === "workspace").map((room) => room.id));
      if (!input.rooms.every((id) => mine.has(id))) throw new BadRequestException("You can only choose rooms you're in.");
    }
    const token = AGENT_TOKEN_PREFIX + randomBytes(32).toString("base64url");
    const row = await this.handle.db.transaction(async (tx) => {
      // One at a time for a person, so that two at once can't both be the last one allowed.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`agents:${person.id}`}))`);
      const [{ n } = { n: 0 }] = await tx.select({ n: count() }).from(agentTokens).where(eq(agentTokens.userId, person.id));
      if (n >= AGENT_LIMITS.tokens) throw new ConflictException(`You can have ${AGENT_LIMITS.tokens} agents. Remove one you don't use.`);
      const [made] = await tx
        .insert(agentTokens)
        .values({ userId: person.id, name: input.name, hash: hashOf(token), access: input.access, rooms: input.rooms && [...new Set(input.rooms)], expiresAt: new Date(Date.now() + input.days * DAY) })
        .returning();
      return made!;
    });
    return { token, agent: view(row) };
  }

  async revoke(userId: string, id: string): Promise<AgentTokenView> {
    const [gone] = await this.handle.db.delete(agentTokens).where(and(eq(agentTokens.id, id), eq(agentTokens.userId, userId))).returning();
    if (!gone) throw new NotFoundException("That agent isn't connected any more.");
    return view(gone);
  }

  /** Whose token this is, or null: unknown, past its time, or its person banned. Asked again on each call, so revoking takes effect at once. */
  async authenticate(token: string): Promise<Agent | null> {
    if (!TOKEN.test(token)) return null;
    const { db } = this.handle;
    const now = new Date();
    const [row] = await db
      .select({ agent: agentTokens, person: { id: user.id, name: user.name, banned: user.banned, banExpires: user.banExpires } })
      .from(agentTokens)
      .innerJoin(user, eq(agentTokens.userId, user.id))
      .where(and(eq(agentTokens.hash, hashOf(token)), gt(agentTokens.expiresAt, now)));
    // Someone who has left a company can't come in through its single sign-on any more. What they left working here stops too.
    if (!row || isBanned(row.person, now) || (await ssoLapsed(db, row.person.id, now))) return null;
    const { id, name, access, rooms } = row.agent;
    // To the minute is enough to see whether it's in use.
    await db.update(agentTokens).set({ lastUsedAt: now }).where(and(eq(agentTokens.id, id), or(isNull(agentTokens.lastUsedAt), lt(agentTokens.lastUsedAt, new Date(now.getTime() - 60_000)))));
    return { id, name, access, rooms, user: { id: row.person.id, name: row.person.name } };
  }
}
