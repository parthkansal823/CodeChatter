import { ensurePersonalOrg, type AuthSession } from "@codechatter/auth";
import {
  ROOM_ACCESS_CHANNEL,
  ROOM_CODE_ALPHABET,
  DEFAULT_ORG_POLICY,
  PUBLIC_OFF_BY_POLICY,
  can,
  roomAccessMessage,
  type CreateRoomInput,
  type CreatedRoom,
  type ExploreRoom,
  type ForkRoomInput,
  type JoinResult,
  type OrgPolicy,
  type RoomAction,
  type RoomInviteLink,
  type RoomRole,
  type RoomSummary,
  type SandboxSize,
  type UpdateRoomInput,
  publicPages,
} from "@codechatter/contracts";
import { schema, type DbHandle } from "@codechatter/db";
import { ForbiddenException, HttpException, Inject, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { and, desc, eq, ilike, isNull, lt, or, sql } from "drizzle-orm";
import type { Redis } from "ioredis";
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { gzipSync } from "node:zlib";

import type { Env } from "../config/env.js";
import { isGuest } from "../demo/guest-domain.js";
import { GithubService, type DownloadedRepo } from "../github/github.service.js";
import { RepoFiles } from "../github/repo-files.js";
import { DB, ENV, VALKEY } from "../infra/tokens.js";
import { NotificationsService } from "../notifications/notifications.service.js";
import { OrgPoliciesService } from "../orgs/org-policies.service.js";
import { RunnerClient, type RoomSandbox } from "../runner/runner.client.js";
import { RoomsRepository } from "./rooms.repository.js";

type RoomRow = NonNullable<Awaited<ReturnType<RoomsRepository["findById"]>>>;

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

export function newRoomCode(): string {
  let code = "";
  for (let i = 0; i < 6; i++) code += ROOM_CODE_ALPHABET[randomInt(ROOM_CODE_ALPHABET.length)];
  return code;
}

/** The sandbox a room's settings ask for: its image ("default" when they name none) and its size. */
export function sandboxOf(room: { settings: Record<string, unknown> }): RoomSandbox {
  const { sandboxImage: image, sandboxSize: size } = room.settings;
  return { image: image === "base" || image === "full" ? image : "default", size: size === "large" ? "large" : "usual" };
}

/** What a new room's template needs of its sandbox, where a server offers it: LaTeX comes with the full image, Android apps need memory to build, and Flutter to run at all. */
function sandboxFor(templateId: string, guest: boolean): Record<string, string> {
  if (templateId === "research") return { sandboxImage: "full" };
  return (templateId === "android" || templateId === "flutter") && !guest ? { sandboxSize: "large" } : {};
}

@Injectable()
export class RoomsService {
  private readonly logger = new Logger(RoomsService.name);

  constructor(
    private readonly rooms: RoomsRepository,
    private readonly github: GithubService,
    private readonly repoFiles: RepoFiles,
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(VALKEY) private readonly valkey: Redis,
    private readonly runner: RunnerClient,
    private readonly notifications: NotificationsService,
    @Inject(ENV) private readonly env: Env,
    private readonly policies: OrgPoliciesService,
  ) {}

  /**
   * Rights in this room changed: one person's, or (no userId) anyone's. Rights are checked
   * when a connection opens, so tell every collab instance to close the sockets concerned
   * (they reconnect with what's left: extensions/revocation.ts) and every API instance to
   * recheck what it has open (EventsGateway). Call it after the database has changed.
   */
  async accessChanged(roomId: string, userId?: string): Promise<void> {
    await this.valkey.publish(ROOM_ACCESS_CHANNEL, roomAccessMessage({ roomId, userId })).catch((error: unknown) => this.logger.warn(`room access: ${String(error)}`));
  }

  /** Someone has these rooms open: what says whether a room is still used. Nothing waits for it, or fails with it. */
  opened(roomIds: string[]): void {
    void this.rooms.markOpened(roomIds).catch((error: unknown) => this.logger.warn(`rooms opened: ${String(error)}`));
  }

  /**
   * A room's invite token. It's made from the server's secret rather than kept, so people who
   * may invite can copy the link again, and the database only ever holds its hash.
   */
  private inviteTokenOf(room: { id: string; settings?: Record<string, unknown> }): string {
    const generation = typeof room.settings?.inviteGeneration === "string" ? room.settings.inviteGeneration : "";
    return createHmac("sha256", this.env.SERVICE_SECRET).update(`room-invite:${room.id}:${generation}`).digest("base64url");
  }

  async inviteLink(roomId: string, userId: string): Promise<RoomInviteLink> {
    const { room } = await this.require(roomId, userId, "room.invite");
    if (room.kind === "interview") throw new ForbiddenException("An interview decides who's in its room.");
    const token = this.inviteTokenOf(room);
    // A room older than this, or SERVICE_SECRET changed: the link shown now becomes the one that works.
    if (room.inviteTokenHash !== sha256(token)) await this.handle.db.update(schema.rooms).set({ inviteTokenHash: sha256(token) }).where(eq(schema.rooms.id, roomId));
    return { token };
  }

  /** A new link. The old one stops working. */
  async resetInviteLink(roomId: string, userId: string): Promise<RoomInviteLink> {
    const { room } = await this.require(roomId, userId, "room.manage");
    if (room.kind === "interview") throw new ForbiddenException("An interview decides who's in its room.");
    const inviteGeneration = randomBytes(12).toString("base64url");
    const token = this.inviteTokenOf({ id: roomId, settings: { inviteGeneration } });
    await this.handle.db
      .update(schema.rooms)
      .set({ inviteTokenHash: sha256(token), settings: sql`${schema.rooms.settings} || ${JSON.stringify({ inviteGeneration })}::jsonb` })
      .where(eq(schema.rooms.id, roomId));
    return { token };
  }

  /**
   * The caller's role in a room, or null. Private rooms 404 for outsiders. The organisation's rules are applied here, so everything that
   * asks for rights is under them: a public room is private where those aren't allowed, and someone the rules keep out is told why.
   */
  async roleIn(roomId: string, userId: string): Promise<{ room: RoomRow; role: RoomRole | null; policy: OrgPolicy }> {
    const found = await this.rooms.findById(roomId);
    if (!found) throw new NotFoundException("Room not found.");
    const policy = await this.policies.of(found.orgId);
    const room = policy.publicRooms ? found : { ...found, visibility: "private" as const };
    const member = await this.rooms.findMember(roomId, userId);
    const role = member?.status === "active" ? member.role : null;
    // Don't confirm a private room exists to someone who isn't in it.
    if (!role && room.visibility === "private") throw new NotFoundException("Room not found.");
    await this.policies.check(policy, room, userId);
    return { room, role, policy };
  }

  async require(roomId: string, userId: string, action: RoomAction) {
    const found = await this.roleIn(roomId, userId);
    // Visitors to public rooms act as viewers without being members.
    const effective = found.role ?? (found.room.visibility === "public" ? "viewer" : null);
    if (!can(effective, action)) throw new ForbiddenException("You don't have access to do that in this room.");
    // Whatever the caller does next with the runner goes with the room's image and size.
    this.runner.noteSandbox(found.room.id, sandboxOf(found.room));
    return { ...found, role: effective as RoomRole };
  }

  /** Refuse where the room's organisation has the AI off, or has spent its month's budget for it. */
  async requireAi(room: { orgId: string }): Promise<void> {
    const refusal = await this.policies.aiRefusal(room.orgId);
    if (refusal) throw new HttpException(refusal.message, refusal.status);
  }

  /** The owner picks the room's sandbox image (base or full), or goes back to the server's default. */
  async setSandboxImage(roomId: string, image: "base" | "full" | "default"): Promise<void> {
    await this.rooms.setSetting(roomId, "sandboxImage", image === "default" ? null : image);
    this.runner.noteSandbox(roomId, { image });
  }

  /** The owner picks how large the room's sandbox is, where the server has a larger size. */
  async setSandboxSize(roomId: string, size: SandboxSize): Promise<void> {
    await this.rooms.setSetting(roomId, "sandboxSize", size === "usual" ? null : size);
    this.runner.noteSandbox(roomId, { size });
  }

  async list(userId: string): Promise<RoomSummary[]> {
    const rows = await this.rooms.listForUser(userId);
    const ids = rows.map((r) => r.room.id);
    const [members, repos, guests, policies] = await Promise.all([this.rooms.membersFor(ids), this.rooms.reposFor(ids), this.rooms.guestsAmong(ids), this.policies.ofMany(rows.map((r) => r.room.orgId))]);
    return rows.map(({ room, role }) => this.summarize(room, role, members.filter((m) => m.roomId === room.id), repos.get(room.id) ?? null, guests.has(room.id), policies.get(room.orgId)));
  }

  async create(session: AuthSession, input: CreateRoomInput): Promise<CreatedRoom> {
    const userId = session.user.id;
    // A session can still name a team they've left, been removed from, or that was deleted.
    const active = session.session.activeOrganizationId;
    const orgId = active && (await this.rooms.isOrgMember(active, userId)) ? active : await ensurePersonalOrg(this.handle.db, session.user);

    const policy = await this.policies.of(orgId);
    if (input.visibility === "public" && !policy.publicRooms) throw new ForbiddenException(PUBLIC_OFF_BY_POLICY);

    // Download first: a repository that can't be imported leaves no empty room behind.
    return input.repo
      ? this.github.download(userId, input.repo, (repo) => this.make(session, input, orgId, policy, repo))
      : this.make(session, input, orgId, policy, null);
  }

  private async make(session: AuthSession, input: CreateRoomInput, orgId: string, policy: OrgPolicy, repo: DownloadedRepo | null): Promise<CreatedRoom> {
    const userId = session.user.id;
    for (let attempt = 0; ; attempt++) {
      const id = newRoomCode();
      // The repository's binary files go in before there's a room, so nobody finds one without its pictures. Never into somebody else's.
      if (repo && (await this.rooms.findById(id))) continue;
      const kept = repo && (await this.repoFiles.keep(id, repo));
      const repoRow = repo && {
        owner: repo.owner,
        name: repo.name,
        branch: repo.branch,
        defaultBranch: repo.defaultBranch,
        commitSha: repo.commitSha,
        files: this.handle.vault.sealBytes("repository", id, gzipSync(JSON.stringify(kept!.files))),
        importedBy: userId,
      };
      const inviteToken = this.inviteTokenOf({ id });
      try {
        const room = await this.rooms.createWithOwner(
          {
            id,
            orgId,
            name: input.name,
            description: input.description,
            templateId: repo ? "blank" : input.templateId,
            ...(!repo && { settings: sandboxFor(input.templateId, isGuest(session.user.email)) }),
            visibility: input.visibility,
            joinPolicy: input.joinPolicy,
            inviteTokenHash: sha256(inviteToken),
            createdBy: userId,
          },
          userId,
          repoRow ?? undefined,
        );
        const me = { roomId: room.id, id: userId, name: session.user.name, image: session.user.image ?? null };
        const imported = repo && {
          repo: `${repo.owner}/${repo.name}`,
          branch: repo.branch,
          commit: repo.commitSha,
          files: kept!.files.length,
          skipped: repo.skipped,
          withoutStore: kept!.withoutStore,
          truncated: repo.truncated,
        };
        return { ...this.summarize(room, "owner", [me], imported?.repo ?? null, isGuest(session.user.email), policy), inviteToken, ...(imported && { imported }) };
      } catch (error) {
        // 31^6 ≈ 887M codes; a collision is rare, so retry a few times.
        if ((error as { code?: string }).code === "23505" && attempt < 5) continue;
        throw error;
      }
    }
  }

  async join(session: AuthSession, code: string, inviteToken?: string): Promise<JoinResult> {
    const userId = session.user.id;
    const found = await this.rooms.findById(code);
    if (!found) throw new NotFoundException("No room has that code. Check it and try again.");
    const policy = await this.policies.of(found.orgId);
    const room = policy.publicRooms ? found : { ...found, visibility: "private" as const };

    const existing = await this.rooms.findMember(room.id, userId);
    if (existing?.status === "active") return { status: "joined", room: await this.summaryFor(room, existing.role) };
    if (existing?.status === "pending") return { status: "pending", roomName: room.name };
    if (existing?.status === "removed") return { status: "refused", roomName: room.name };

    const tokenValid =
      Boolean(inviteToken && room.inviteTokenHash) &&
      timingSafeEqual(Buffer.from(sha256(inviteToken!)), Buffer.from(room.inviteTokenHash!));

    let role: RoomRole;
    if (tokenValid) role = "editor";
    else if (room.visibility === "public" && room.joinPolicy !== "invite") role = "viewer";
    else if (room.visibility === "public") throw new ForbiddenException("This room needs an invite link to join.");
    else throw new NotFoundException("No room has that code. Check it and try again.");

    // Said now, to someone holding the link, rather than after an owner has approved them.
    await this.policies.check(policy, room, userId);
    if (room.joinPolicy === "approval") {
      await this.rooms.addMember(room.id, userId, role, "pending");
      void this.notifications.notifyOwners(room.id, userId, "room.requested", role).catch(() => {});
      return { status: "pending", roomName: room.name };
    }
    await this.rooms.addMember(room.id, userId, role, "active");
    void this.notifications.notifyOwners(room.id, userId, "room.joined", role).catch(() => {});
    return { status: "joined", room: await this.summaryFor(room, role) };
  }

  /** Change the room's name, description, visibility or join policy. */
  async update(roomId: string, userId: string, input: UpdateRoomInput): Promise<RoomSummary> {
    const { role, room: before, policy } = await this.require(roomId, userId, "room.manage");
    if (input.visibility === "public" && before.kind === "interview") throw new ForbiddenException("An interview's room stays private: a candidate's work is in it.");
    if (input.visibility === "public" && !policy.publicRooms) throw new ForbiddenException(PUBLIC_OFF_BY_POLICY);
    const set = Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined));
    await this.handle.db.update(schema.rooms).set({ ...set, updatedAt: new Date() }).where(eq(schema.rooms.id, roomId));
    // Visitors who aren't members were watching. Now they can't.
    if (before.visibility === "public" && input.visibility === "private") await this.accessChanged(roomId);
    const room = await this.rooms.findById(roomId);
    return this.summaryFor(room!, role!);
  }

  /** Public rooms, most recently active first; `q` narrows by name or description. */
  async explore(q: string | undefined, before: string | undefined): Promise<ExploreRoom[]> {
    const { rooms, user, roomMembers } = schema;
    const words = q?.trim().slice(0, 80);
    const rows = await this.handle.db
      .select({
        id: rooms.id,
        name: rooms.name,
        description: rooms.description,
        templateId: rooms.templateId,
        settings: rooms.settings,
        lastActiveAt: rooms.lastActiveAt,
        owner: user.name,
        memberCount: sql<number>`(select count(*)::int from ${roomMembers} m where m.room_id = ${rooms.id} and m.status = 'active')`,
      })
      .from(rooms)
      .leftJoin(user, eq(rooms.createdBy, user.id))
      .where(
        and(
          eq(rooms.visibility, "public"),
          isNull(rooms.archivedAt),
          // Not those only their organisation may open, nor where public rooms aren't allowed.
          sql`not exists (select 1 from ${schema.orgPolicies} p where p.org_id = ${rooms.orgId} and (p.policy->>'publicRooms' = 'false' or p.policy->>'guests' = 'false'))`,
          words ? or(ilike(rooms.name, `%${escapeLike(words)}%`), ilike(rooms.description, `%${escapeLike(words)}%`)) : undefined,
          before ? lt(rooms.lastActiveAt, new Date(before)) : undefined,
        ),
      )
      .orderBy(desc(rooms.lastActiveAt))
      .limit(30);
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      description: row.description,
      templateId: row.templateId,
      owner: row.owner,
      memberCount: row.memberCount,
      lastActiveAt: row.lastActiveAt.toISOString(),
      forkedFrom: forkedFromOf(row),
    }));
  }

  /**
   * A new room of yours from one you can see (its files are copied in by your browser,
   * which has them): private and blank to begin with, and it remembers where it came from.
   */
  async fork(session: AuthSession, sourceId: string, input: ForkRoomInput): Promise<CreatedRoom> {
    const { room: source } = await this.require(sourceId, session.user.id, "room.view");
    if (source.kind === "interview") throw new ForbiddenException("An interview room can't be forked.");
    const created = await this.create(session, { name: input.name, description: source.description, templateId: "blank", visibility: "private", joinPolicy: "invite" } as CreateRoomInput);
    const forkedFrom = { id: source.id, name: source.name };
    await this.rooms.setSetting(created.id, "forkedFrom", forkedFrom);
    return { ...created, forkedFrom };
  }

  /** Everyone in the room (active members): for @mentions and the like. */
  async members(roomId: string, userId: string): Promise<Array<{ id: string; name: string; image: string | null; role: RoomRole }>> {
    await this.require(roomId, userId, "room.view");
    const rows = await this.handle.db
      .select({ id: schema.user.id, name: schema.user.name, image: schema.user.image, role: schema.roomMembers.role })
      .from(schema.roomMembers)
      .innerJoin(schema.user, eq(schema.roomMembers.userId, schema.user.id))
      .where(and(eq(schema.roomMembers.roomId, roomId), eq(schema.roomMembers.status, "active")));
    return rows.map((row) => ({ ...row, image: row.image ?? null }));
  }

  async get(roomId: string, userId: string): Promise<RoomSummary> {
    const { room, role } = await this.require(roomId, userId, "room.view");
    return this.summaryFor(room, role);
  }

  async remove(roomId: string, userId: string): Promise<RoomRow> {
    const { room } = await this.require(roomId, userId, "room.delete");
    await this.rooms.deleteRoom(roomId);
    await this.accessChanged(roomId);
    return room;
  }

  private async summaryFor(room: RoomRow, role: RoomRole): Promise<RoomSummary> {
    const [members, repos, guests, policy] = await Promise.all([this.rooms.membersFor([room.id]), this.rooms.reposFor([room.id]), this.rooms.guestsAmong([room.id]), this.policies.of(room.orgId)]);
    return this.summarize(room, role, members, repos.get(room.id) ?? null, guests.size > 0, policy);
  }

  private summarize(
    room: RoomRow,
    role: RoomRole,
    members: Array<{ id: string; name: string; image: string | null }>,
    repo: string | null,
    /** Made by a demo's guest. */
    guest: boolean,
    policy: OrgPolicy = DEFAULT_ORG_POLICY,
  ): RoomSummary {
    return {
      id: room.id,
      name: room.name,
      description: room.description,
      templateId: room.templateId,
      kind: room.kind,
      repo,
      visibility: policy.publicRooms ? room.visibility : "private",
      joinPolicy: room.joinPolicy,
      role,
      memberCount: members.length,
      members: members.slice(0, 5).map(({ id, name, image }) => ({ id, name, image })),
      updatedAt: room.updatedAt.toISOString(),
      lastActiveAt: room.lastActiveAt.toISOString(),
      forkedFrom: forkedFromOf(room),
      policy: { publicRooms: policy.publicRooms, publicPages: publicPages(policy, { kind: room.kind, guest }), ai: policy.ai, aiEdits: policy.aiEdits, internet: policy.internet },
    };
  }
}

/** Where a room was forked from, when its settings say so. */
function forkedFromOf(room: { settings: Record<string, unknown> }): { id: string; name: string } | null {
  const value = room.settings?.forkedFrom as { id?: unknown; name?: unknown } | undefined;
  return value && typeof value.id === "string" && typeof value.name === "string" ? { id: value.id, name: value.name } : null;
}

/** A LIKE pattern's own wildcards, taken literally. */
const escapeLike = (text: string) => text.replace(/[\\%_]/g, (c) => `\\${c}`);
