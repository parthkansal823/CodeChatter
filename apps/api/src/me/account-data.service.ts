/** A person's own data: everything kept about them in one file, and deleting their account with what's only theirs. */
import { planDeletion, type AccountDeletionPlan, type AccountDeletionView, type DeleteAccountInput } from "@codechatter/contracts";
import { ensurePersonalOrg, verifyPassword, type Auth, type AuthSession } from "@codechatter/auth";
import type { RoomFiles } from "../blobs/room-files.js";
import { schema, type Db, type DbHandle } from "@codechatter/db";
import { BadRequestException, ConflictException, ForbiddenException, HttpException, Inject, Injectable, Logger } from "@nestjs/common";
import { and, asc, eq, inArray, like, or, sql } from "drizzle-orm";
import type { Redis } from "ioredis";

import { isInstanceAdmin } from "../admin/admin-policy.js";
import { RateLimiter } from "../ai/rate-limit.js";
import { openTraceInput } from "../ai/traces.js";
import { AuditService } from "../audit/audit.service.js";
import { AUTH, DB, ROOM_FILES, VALKEY } from "../infra/tokens.js";
import { MailService } from "../mail/mail.service.js";
import { UNREADABLE_MESSAGE } from "../messages/messages.helpers.js";
import { openPayload } from "../notifications/notifications.service.js";
import { EventsGateway } from "../realtime/events.gateway.js";
import { terminalSessionPrefix } from "../realtime/terminal.proxy.js";
import { RoomsService } from "../rooms/rooms.service.js";
import { RunnerClient } from "../runner/runner.client.js";

/** How new a sign-in has to be to stand in for a password. */
const RECENT_MS = 10 * 60_000;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
const owns = (role: string) => role.split(",").includes("owner");

@Injectable()
export class AccountDataService {
  private readonly logger = new Logger(AccountDataService.name);
  private readonly exports: RateLimiter;
  private readonly deletions: RateLimiter;

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(AUTH) private readonly auth: Auth,
    @Inject(VALKEY) redis: Redis,
    @Inject(ROOM_FILES) private readonly files: RoomFiles | null,
    private readonly rooms: RoomsService,
    private readonly runner: RunnerClient,
    private readonly events: EventsGateway,
    private readonly audit: AuditService,
    private readonly mail: MailService,
  ) {
    this.exports = new RateLimiter(redis, { limit: 5, windowSeconds: 3600, prefix: "me:export" });
    // Each try is a guess at the password.
    this.deletions = new RateLimiter(redis, { limit: 5, windowSeconds: 900, prefix: "me:delete" });
  }

  private async limit(limiter: RateLimiter, userId: string): Promise<void> {
    const { allowed, retryAfterSeconds } = await limiter.hit(userId);
    if (!allowed) throw new HttpException(`That's a lot of tries. Try again in ${Math.ceil(retryAfterSeconds / 60)} minutes.`, 429);
  }

  /**
   * What the database holds about them. Rooms' files aren't in it: each room downloads as a zip. Secrets (password
   * hashes, tokens, two-factor codes) are only said to exist. As a candidate they get their own answers, not what was written about them.
   */
  async export(user: AuthSession["user"]): Promise<Record<string, unknown>> {
    await this.limit(this.exports, user.id);
    const { db, vault } = this.handle;
    const { account, agentTokens, aiTraces, auditEvents, githubTokens, interviewAnswers, interviews, member, messages, notifications, organization, roomMembers, rooms, scimUser, session, userSettings, userStatus } = schema;
    const mine = await db.select({ id: interviews.id, mode: interviews.mode, name: interviews.candidateName, email: interviews.candidateEmail, status: interviews.status, joinedAt: interviews.candidateJoinedAt, finishedAt: interviews.finishedAt }).from(interviews).where(eq(interviews.candidateUserId, user.id));
    const [signIn, sessions, settings, status, github, organisations, directories, roomRows, sent, notices, activity, ai, agents, answers] = await Promise.all([
      db.select({ with: account.providerId, since: account.createdAt }).from(account).where(eq(account.userId, user.id)),
      db.select({ startedAt: session.createdAt, expiresAt: session.expiresAt, ip: session.ipAddress, browser: session.userAgent }).from(session).where(eq(session.userId, user.id)),
      db.select({ editor: userSettings.editor, themes: userSettings.themes, quietHours: userSettings.quietHours, roomWelcomeDone: userSettings.roomWelcomeDone, updatedAt: userSettings.updatedAt }).from(userSettings).where(eq(userSettings.userId, user.id)),
      db.select({ status: userStatus.kind, message: userStatus.message, until: userStatus.until, since: userStatus.updatedAt }).from(userStatus).where(eq(userStatus.userId, user.id)),
      db.select({ login: githubTokens.login, savedAt: githubTokens.updatedAt }).from(githubTokens).where(eq(githubTokens.userId, user.id)),
      db.select({ id: organization.id, name: organization.name, role: member.role, since: member.createdAt }).from(member).innerJoin(organization, eq(member.organizationId, organization.id)).where(eq(member.userId, user.id)),
      db.select({ organisation: organization.name, userName: scimUser.userName, email: scimUser.primaryEmail, name: scimUser.formattedName, active: scimUser.active, since: scimUser.createdAt }).from(scimUser).innerJoin(organization, eq(scimUser.provisioningDomainId, organization.id)).where(eq(scimUser.userId, user.id)),
      db.select({ id: rooms.id, name: rooms.name, kind: rooms.kind, role: roomMembers.role, status: roomMembers.status, since: roomMembers.createdAt }).from(roomMembers).innerJoin(rooms, eq(roomMembers.roomId, rooms.id)).where(eq(roomMembers.userId, user.id)),
      db.select({ room: messages.roomId, kind: messages.kind, text: messages.body, attachments: messages.attachments, sentAt: messages.createdAt, editedAt: messages.editedAt, deletedAt: messages.deletedAt }).from(messages).where(eq(messages.userId, user.id)).orderBy(asc(messages.id)),
      db.select({ type: notifications.type, room: notifications.roomId, details: notifications.payload, at: notifications.createdAt }).from(notifications).where(eq(notifications.userId, user.id)).orderBy(asc(notifications.id)),
      db.select({ action: auditEvents.action, on: auditEvents.targetType, id: auditEvents.targetId, ip: auditEvents.ip, browser: auditEvents.userAgent, at: auditEvents.createdAt }).from(auditEvents).where(eq(auditEvents.actorId, user.id)).orderBy(asc(auditEvents.id)),
      db.select({ room: aiTraces.roomId, mode: aiTraces.mode, model: aiTraces.model, asked: aiTraces.input, answered: aiTraces.output, at: aiTraces.createdAt }).from(aiTraces).where(eq(aiTraces.userId, user.id)).orderBy(asc(aiTraces.id)),
      db.select({ name: agentTokens.name, access: agentTokens.access, rooms: agentTokens.rooms, since: agentTokens.createdAt, expiresAt: agentTokens.expiresAt, lastUsedAt: agentTokens.lastUsedAt }).from(agentTokens).where(eq(agentTokens.userId, user.id)),
      mine.length ? db.select({ interview: interviewAnswers.interviewId, question: interviewAnswers.questionId, choices: interviewAnswers.choiceIds, text: interviewAnswers.text }).from(interviewAnswers).where(inArray(interviewAnswers.interviewId, mine.map((row) => row.id))) : [],
    ]);
    return {
      about: "Everything CodeChatter's database keeps about you. A room's files aren't here: download each room as a zip from its Files menu. Passwords, tokens and codes are left out.",
      exportedAt: new Date(),
      profile: { id: user.id, name: user.name, email: user.email, emailVerified: user.emailVerified, image: user.image ?? null, createdAt: user.createdAt, twoFactor: Boolean((user as { twoFactorEnabled?: boolean | null }).twoFactorEnabled) },
      signIn,
      sessions,
      settings: settings[0] ?? null,
      status: status[0] ?? null,
      github: github[0] ?? null,
      organisations,
      // What a company's directory says about them, where an organisation has one connected.
      companyDirectories: directories,
      rooms: roomRows,
      messages: sent.map((message) => ({ ...message, text: vault.readText("chat", message.room, message.text, UNREADABLE_MESSAGE) })),
      notifications: notices.map(({ details, ...notice }) => ({ ...notice, details: openPayload(vault, user.id, details) })),
      activity,
      ai: ai.map(({ asked, answered, ...row }) => ({ ...row, asked: openTraceInput(vault, row.room, asked), answered: vault.readText("trace", row.room, answered, "") })),
      agents,
      interviews: mine.map(({ id, ...row }) => ({ ...row, answers: answers.filter((answer) => answer.interview === id).map(({ question, choices, text }) => ({ question, choices, text })) })),
    };
  }

  /** What deleting the account would do. With `lock`, as it stands until the transaction ends. */
  private async plan(db: Db | Tx, userId: string, lock: boolean): Promise<AccountDeletionPlan> {
    const { member, organization, roomMembers, rooms, user } = schema;
    // The person's row first: nobody can add them to anything while it's held.
    const people = db.select({ role: user.role }).from(user).where(eq(user.id, userId));
    const [person] = await (lock ? people.for("update") : people);
    const memberships = await db.select({ organizationId: member.organizationId }).from(member).where(eq(member.userId, userId));
    const orgIds = memberships.map((row) => row.organizationId);
    const orgQuery = db.select({ id: organization.id, name: organization.name, slug: organization.slug }).from(organization).where(inArray(organization.id, orgIds)).orderBy(asc(organization.id));
    const orgs = orgIds.length ? await (lock ? orgQuery.for("update") : orgQuery) : [];
    const orgMembers = orgIds.length ? await db.select({ orgId: member.organizationId, userId: member.userId, role: member.role }).from(member).where(inArray(member.organizationId, orgIds)) : [];
    const organisations = orgs.map((org) => {
      const all = orgMembers.filter((row) => row.orgId === org.id);
      return {
        id: org.id,
        name: org.name,
        personal: org.slug === `u-${userId}`,
        owner: all.some((row) => row.userId === userId && owns(row.role)),
        others: all.filter((row) => row.userId !== userId).map((row) => ({ owner: owns(row.role) })),
      };
    });
    const joined = await db.select({ id: roomMembers.roomId }).from(roomMembers).where(and(eq(roomMembers.userId, userId), eq(roomMembers.status, "active")));
    // Only a workspace that goes takes rooms they aren't in with it: a company's other rooms aren't looked at, or locked.
    const goingIds = organisations.filter((org) => org.personal || org.others.length === 0).map((org) => org.id);
    const which = or(joined.length ? inArray(rooms.id, joined.map((row) => row.id)) : undefined, goingIds.length ? inArray(rooms.orgId, goingIds) : undefined);
    const roomQuery = db.select({ id: rooms.id, name: rooms.name, orgId: rooms.orgId, kind: rooms.kind }).from(rooms).where(which).orderBy(asc(rooms.id));
    const roomRows = which ? await (lock ? roomQuery.for("update") : roomQuery) : [];
    const roomPeople = roomRows.length
      ? await db.select({ roomId: roomMembers.roomId, userId: roomMembers.userId, role: roomMembers.role }).from(roomMembers).where(and(inArray(roomMembers.roomId, roomRows.map((row) => row.id)), eq(roomMembers.status, "active"))).orderBy(asc(roomMembers.createdAt))
      : [];
    return planDeletion({
      userId,
      instanceAdmin: isInstanceAdmin(person?.role),
      organisations,
      rooms: roomRows.map((row) => {
        const all = roomPeople.filter((each) => each.roomId === row.id);
        return {
          id: row.id,
          name: row.name,
          organisationId: row.orgId,
          interview: row.kind === "interview",
          role: all.find((each) => each.userId === userId)?.role ?? null,
          others: all.filter((each) => each.userId !== userId).map((each) => ({ userId: each.userId, owner: each.role === "owner" })),
        };
      }),
    });
  }

  private async passwordHash(userId: string): Promise<string | null> {
    const [row] = await this.handle.db.select({ password: schema.account.password }).from(schema.account).where(and(eq(schema.account.userId, userId), eq(schema.account.providerId, "credential")));
    return row?.password || null;
  }

  private recent(session: AuthSession): boolean {
    return Date.now() - new Date(session.session.createdAt).getTime() < RECENT_MS;
  }

  async view(session: AuthSession): Promise<AccountDeletionView> {
    const plan = await this.plan(this.handle.db, session.user.id, false);
    const heirs = [...new Set(plan.moves.map((move) => move.to))];
    const names = heirs.length ? await this.handle.db.select({ id: schema.user.id, name: schema.user.name }).from(schema.user).where(inArray(schema.user.id, heirs)) : [];
    return {
      ...plan,
      moves: plan.moves.map((move) => ({ ...move, to: names.find((person) => person.id === move.to)?.name ?? "its other owner" })),
      confirmWith: (await this.passwordHash(session.user.id)) ? "password" : "recent-sign-in",
      recentSignIn: this.recent(session),
    };
  }

  async delete(session: AuthSession, input: DeleteAccountInput): Promise<void> {
    const { user } = session;
    // An admin looking at the app as someone else can't delete them from there.
    if ((session.session as { impersonatedBy?: string | null }).impersonatedBy) throw new ForbiddenException("Only the person themselves can delete their account.");
    if (input.email.toLowerCase() !== user.email.toLowerCase()) throw new BadRequestException("That isn't this account's email address.");
    await this.limit(this.deletions, user.id);
    const hash = await this.passwordHash(user.id);
    if (hash ? !input.password || !(await verifyPassword({ hash, password: input.password })) : !this.recent(session)) {
      throw new ForbiddenException(hash ? "That password isn't right." : "Sign out and in again first, so we know it's you.");
    }

    const { db } = this.handle;
    const { auditEvents, docSnapshots, docUpdates, member, organization, roomMembers, rooms } = schema;
    // Where a room of theirs goes when they do. Made before the transaction: it's harmless if nothing comes of it.
    const homes = new Map<string, string>();
    for (const { to } of (await this.plan(db, user.id, false)).moves) {
      const [heir] = await db.select({ id: schema.user.id, name: schema.user.name }).from(schema.user).where(eq(schema.user.id, to));
      if (heir) homes.set(to, await ensurePersonalOrg(db, heir));
    }
    const { auth } = this;
    const done = await db.transaction(async (tx) => {
      const plan = await this.plan(tx, user.id, true);
      if (plan.blockers.length) throw new ConflictException("Something still needs another owner first. Look at the list again.");
      if (plan.moves.some((move) => !homes.has(move.to))) throw new ConflictException("Who's in your rooms just changed. Look at the list again.");
      const left = await tx.select({ id: roomMembers.roomId }).from(roomMembers).where(eq(roomMembers.userId, user.id));
      const companies = await tx.select({ id: member.organizationId }).from(member).where(eq(member.userId, user.id));
      for (const move of plan.moves) await tx.update(rooms).set({ orgId: homes.get(move.to)!, updatedAt: new Date() }).where(eq(rooms.id, move.id));
      const roomIds = plan.rooms.map((room) => room.id);
      if (roomIds.length) await tx.delete(rooms).where(inArray(rooms.id, roomIds));
      const orgIds = [...plan.organisations.map((org) => org.id)];
      await tx.delete(organization).where(or(eq(organization.slug, `u-${user.id}`), orgIds.length ? inArray(organization.id, orgIds) : undefined));
      // What an organisation's log says they did stays, without where they were.
      await tx.update(auditEvents).set({ ip: null, userAgent: null }).where(eq(auditEvents.actorId, user.id));
      // Every device, through the sign-in library: it also ends what each has open. Before the row goes, which would take the sessions silently.
      await (await auth.$context).internalAdapter.deleteUserSessions(user.id);
      await tx.delete(schema.user).where(eq(schema.user.id, user.id));
      const kept = await tx.select({ id: organization.id }).from(organization).where(inArray(organization.id, companies.map((org) => org.id)));
      return { roomIds, moved: plan.moves.map((move) => move.id), left: left.map((room) => room.id).filter((id) => !roomIds.includes(id)), kept: kept.map((org) => org.id) };
    });

    // It's done; what's left is tidying that other parts can catch up on (room-janitor.ts).
    const quietly = (what: string) => (error: unknown) => void this.logger.warn(`${what}: ${String(error)}`);
    await Promise.all([
      ...done.roomIds.map((id) => this.rooms.accessChanged(id)),
      ...done.left.map(async (id) => {
        await this.rooms.accessChanged(id, user.id);
        this.events.peopleChanged(id);
      }),
    ]);
    const documents = or(like(docUpdates.docName, `room:______:mine:${user.id}`), ...done.roomIds.map((id) => like(docUpdates.docName, `room:${id}:%`)));
    const snapshots = or(like(docSnapshots.docName, `room:______:mine:${user.id}`), ...done.roomIds.map((id) => like(docSnapshots.docName, `room:${id}:%`)));
    const forget = async () => {
      await db.delete(docUpdates).where(documents);
      await db.delete(docSnapshots).where(snapshots);
    };
    await forget().catch(quietly("deleting documents"));
    // Again once collab has let go of what was open, which it saves as it closes.
    setTimeout(() => void forget().catch(quietly("deleting documents")), 15_000).unref();
    void Promise.all([
      ...done.roomIds.flatMap((id) => [this.runner.destroyRoom(id, user).catch(quietly("removing a sandbox")), this.files?.deleteRoom(id).catch(quietly("deleting files"))]),
      ...done.left.map((id) => this.runner.closeTerminals(id, user, terminalSessionPrefix(user.id)).catch(quietly("closing terminals"))),
    ]);
    for (const orgId of done.kept) await this.audit.record({ orgId, actorId: null, action: "account.delete", targetType: "user", targetId: user.id, data: { name: user.name } });
    void this.mail.sendAccountDeleted({ email: user.email, name: user.name }).catch(quietly("telling them by email"));
    this.logger.log(`account deleted: ${done.roomIds.length} rooms removed, ${done.moved.length} moved`);
  }
}
