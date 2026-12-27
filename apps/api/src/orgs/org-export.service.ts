/**
 * An organisation's owner takes out what it has, as one zip written while it downloads: room by room, a page of files at a time, so
 * its size is never held here. Owning an organisation doesn't open its rooms (RoomsService.roleIn), so each room is asked about, and one this person couldn't open
 * comes by name only. Nothing here starts a sandbox: files come from the live document, and pages, drawings and tasks from collab.
 */
import type { AuthSession } from "@codechatter/auth";
import type { RoomFiles } from "../blobs/room-files.js";
import { blobKey, policyRefusal, type OrgExportProgress, type OrgExportState, type OrgExportTicket, type OrgExportView } from "@codechatter/contracts";
import { orgPersonFacts, schema, type DbHandle } from "@codechatter/db";
import { ConflictException, ForbiddenException, HttpException, HttpStatus, Inject, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { and, asc, eq, gt, lt, or, sql } from "drizzle-orm";
import type { Request, Response } from "express";
import type { Redis } from "ioredis";
import { randomUUID } from "node:crypto";
import type { EventEmitter } from "node:events";

import { RateLimiter } from "../ai/rate-limit.js";
import { auditCsv, auditCsvRow } from "../audit/audit-csv.js";
import { auditItems } from "../audit/audit-items.js";
import { AuditService } from "../audit/audit.service.js";
import { CollabClient } from "../collab/collab.client.js";
import { DB, ROOM_FILES, VALKEY } from "../infra/tokens.js";
import { InterviewsService } from "../interviews/interviews.service.js";
import { MessagesService } from "../messages/messages.service.js";
import { RoomsRepository } from "../rooms/rooms.repository.js";
import { RoomsService } from "../rooms/rooms.service.js";
import { RunnerClient } from "../runner/runner.client.js";
import { exportedInterview, exportReadme, webhookAddress, type ClosedRoom, type IncompleteRoom } from "./org-export.js";
import { OrgPoliciesService } from "./org-policies.service.js";
import { cleanName, ZipPaths } from "./zip-paths.js";
import { ZipWriter } from "./zip-writer.js";

const ONLY_OWNERS = "Only the organisation's owners can export it.";
const PAGE = 500;
/** From asking for it to the browser fetching it. */
const START_WITHIN_MS = 10 * 60_000;
const KEEP_SECONDS = 3600;
/** A browser that takes nothing for this long has gone, whatever its connection says. */
const STALLED_MS = 10 * 60_000;
/** No word for this long from an export that said it was running: its API went away. */
const LOST_MS = 60_000;
const FILES_WITHIN_MS = 60_000;
/** Someone's place in a room is asked about again after this many of its pages and drawings. */
const ASK_EVERY = 50;
/** With this many rooms' files unread one after another, it's the service that's away, and waiting for each would take hours. */
const GIVE_UP_AFTER = 5;
/** In room.json; past this, only how many. */
const MOST_LISTED = 1000;

type Person = AuthSession["user"];
type RoomRow = Pick<typeof schema.rooms.$inferSelect, "id" | "name" | "kind" | "createdAt" | "lastActiveAt">;
type Saved = OrgExportProgress & { userId: string; orgId: string; at: number };
type LeftOut = { path: string; why: string };

/** The download is over before its end: the browser went, or the person is no longer an owner. */
class Stopped extends Error {}

/** The response's next event of this name, or an error once the browser has gone or takes nothing any more. */
function next(response: EventEmitter, event: "drain" | "finish", gone: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const settle = (error?: Error) => {
      clearTimeout(timer);
      response.off(event, arrived);
      gone.removeEventListener("abort", left);
      if (error) reject(error);
      else resolve();
    };
    const arrived = () => settle();
    const left = () => settle(new Stopped());
    const timer = setTimeout(left, STALLED_MS);
    response.once(event, arrived);
    gone.addEventListener("abort", left);
    if (gone.aborted) left();
  });
}

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;
const isOwner = (role: string | undefined) => role?.split(",").includes("owner") ?? false;

@Injectable()
export class OrgExportService {
  private readonly logger = new Logger(OrgExportService.name);
  private readonly limit: RateLimiter;

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(VALKEY) private readonly redis: Redis,
    @Inject(ROOM_FILES) private readonly stored: RoomFiles | null,
    private readonly rooms: RoomsService,
    private readonly roomRows: RoomsRepository,
    private readonly policies: OrgPoliciesService,
    private readonly messages: MessagesService,
    private readonly interviews: InterviewsService,
    private readonly runner: RunnerClient,
    private readonly collab: CollabClient,
    private readonly audit: AuditService,
  ) {
    this.limit = new RateLimiter(redis, { limit: 5, windowSeconds: 3600, prefix: "org:export" });
  }

  private get db() {
    return this.handle.db;
  }

  /** The same answer for an organisation that doesn't exist: someone who guesses an id learns nothing. */
  private async requireOwner(orgId: string, userId: string): Promise<{ id: string; name: string; slug: string; createdAt: Date }> {
    const { member, organization } = schema;
    const [row] = await this.db
      .select({ role: member.role, id: organization.id, name: organization.name, slug: organization.slug, createdAt: organization.createdAt })
      .from(member)
      .innerJoin(organization, eq(member.organizationId, organization.id))
      .where(and(eq(member.organizationId, orgId), eq(member.userId, userId)))
      .limit(1);
    if (!row || !isOwner(row.role)) throw new ForbiddenException(ONLY_OWNERS);
    return { id: row.id, name: row.name, slug: row.slug, createdAt: row.createdAt };
  }

  /** What they'd get, before they ask for it. Each room is asked about again as it's exported. */
  async view(orgId: string, userId: string): Promise<OrgExportView> {
    await this.requireOwner(orgId, userId);
    const { rooms } = schema;
    const [policy, facts] = await Promise.all([this.policies.of(orgId), orgPersonFacts(this.db, orgId, userId)]);
    const refusal = policyRefusal(policy, facts, "workspace");
    const isIn = sql`exists (select 1 from room_members m where m.room_id = rooms.id and m.user_id = ${userId} and m.status = 'active')`;
    const mayOpen = policy.publicRooms ? sql`(rooms.visibility = 'public' or ${isIn})` : isIn;
    const [row] = await this.db.select({ rooms: sql<number>`count(*)::int`, open: sql<number>`(count(*) filter (where ${mayOpen}))::int` }).from(rooms).where(eq(rooms.orgId, orgId));
    return { rooms: row?.rooms ?? 0, open: refusal ? 0 : (row?.open ?? 0), refusal: refusal ? "Your organisation's policies ask for two-factor sign-in to open its rooms, and your account doesn't have it on." : null };
  }

  /** A download to start, once. Asked for apart from the file, so that whatever is wrong can be said on the page. */
  async create(orgId: string, userId: string): Promise<OrgExportTicket> {
    const { rooms } = await this.view(orgId, userId);
    const { allowed, retryAfterSeconds } = await this.limit.hit(userId);
    if (!allowed) throw new HttpException(`That's a lot of exports. Try again in ${Math.ceil(retryAfterSeconds / 60)} minutes.`, HttpStatus.TOO_MANY_REQUESTS);
    const id = randomUUID();
    await this.save(id, { state: "ready", rooms, done: 0, closed: 0, incomplete: 0, bytes: 0, userId, orgId, at: Date.now() });
    return { id };
  }

  private key = (id: string) => `org-export:${id}`;

  private async save(id: string, saved: Saved): Promise<void> {
    await this.redis.set(this.key(id), JSON.stringify(saved), "EX", KEEP_SECONDS);
  }

  private async load(orgId: string, userId: string, id: string): Promise<Saved> {
    await this.requireOwner(orgId, userId);
    const raw = await this.redis.get(this.key(id));
    const saved = raw ? (JSON.parse(raw) as Saved) : null;
    if (!saved || saved.orgId !== orgId || saved.userId !== userId) throw new NotFoundException("That export is over. Start another from Settings.");
    return saved;
  }

  async progress(orgId: string, userId: string, id: string): Promise<OrgExportProgress> {
    const { userId: _, orgId: __, at, ...progress } = await this.load(orgId, userId, id);
    return progress.state === "running" && Date.now() - at > LOST_MS ? { ...progress, state: "failed" } : progress;
  }

  /** The zip itself, into the response. Errors before its first byte are answers; after it, the connection is cut, so half a zip never looks whole. */
  async send(orgId: string, user: Person, id: string, request: Request, response: Response): Promise<void> {
    const org = await this.requireOwner(orgId, user.id);
    const saved = await this.load(orgId, user.id, id);
    if (Date.now() - saved.at > START_WITHIN_MS && saved.state === "ready") throw new NotFoundException("That export is over. Start another from Settings.");
    if ((await this.redis.set(`${this.key(id)}:started`, "1", "EX", KEEP_SECONDS, "NX")) !== "OK") throw new ConflictException("That export has started already. Start another from Settings.");

    const started = new Date();
    const progress: Saved = { ...saved, state: "running", at: Date.now() };
    const tell = async (state: OrgExportState = "running") => {
      progress.state = state;
      progress.at = Date.now();
      await this.save(id, { ...progress }).catch((error: unknown) => this.logger.warn(`export progress: ${String(error)}`));
    };
    await tell();
    // What leaves is on record from the start, however much of it arrives.
    await this.audit.record({ orgId, actorId: user.id, action: "org.export", targetType: "organization", targetId: orgId, data: { rooms: saved.rooms } }, request);

    const gone = new AbortController();
    response.once("close", () => gone.abort());
    response.on("error", () => gone.abort());
    if (response.destroyed) gone.abort();
    const name = org.slug.replace(/[^a-z0-9_-]/gi, "-").slice(0, 80) || "organisation";
    response.status(200).set({
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${name}-${started.toISOString().slice(0, 10)}.zip"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    });
    response.flushHeaders();

    const zip = new ZipWriter(async (chunk) => {
      if (gone.signal.aborted) throw new Stopped();
      if (!response.write(chunk)) await next(response, "drain", gone.signal);
      progress.bytes += chunk.length;
    });
    let telling: Promise<void> = Promise.resolve();
    const beat = setInterval(() => (telling = tell()), 1500);
    let end: OrgExportState = "failed";
    try {
      await this.write({ zip, org, user, started, progress, signal: gone.signal });
      response.end();
      // "finish": the last of it has been handed over. Waiting for it means a browser that leaves now isn't told it's done.
      if (!response.writableFinished) await next(response, "finish", gone.signal);
      end = "done";
    } catch (error) {
      // Leaving it unfinished is what tells the browser that it failed.
      response.destroy();
      if (gone.signal.aborted || error instanceof Stopped) end = response.writableFinished ? "done" : "stopped";
      else this.logger.error(`export of ${orgId} failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
    } finally {
      clearInterval(beat);
      await telling;
      await tell(end);
    }
  }

  private async write(job: { zip: ZipWriter; org: { id: string; name: string; slug: string; createdAt: Date }; user: Person; started: Date; progress: Saved; signal: AbortSignal }): Promise<void> {
    const { zip, org, user, started, progress, signal } = job;
    const paths = new ZipPaths();
    await zip.add(paths.file("organisation.json"), json(await this.organisation(org, user, started)), started);
    await zip.add(paths.file("audit-log.csv"), this.auditLog(org.id), started);

    const closed: ClosedRoom[] = [];
    const incomplete: IncompleteRoom[] = [];
    let opened = 0;
    const unread = { files: 0, rest: 0 };
    for await (const room of this.roomsOf(org.id)) {
      if (signal.aborted) throw new Stopped();
      // An export can take long enough for someone to stop being an owner.
      await this.requireOwner(org.id, user.id).catch((error: unknown) => {
        throw error instanceof ForbiddenException ? new Stopped() : error;
      });
      const folder = `rooms/${cleanName(`${room.id} ${room.name}`, 80)}/`;
      const facts = { code: room.id, name: room.name, kind: room.kind, createdAt: room.createdAt, lastActiveAt: room.lastActiveAt };
      const refused = await this.refusal(room.id, user.id);
      if (refused === "gone") {
        progress.done += 1;
        continue;
      }
      if (refused) {
        closed.push({ id: room.id, name: room.name, why: refused.why });
        await zip.add(`${folder}room.json`, json({ ...facts, inFull: false, why: refused.why ?? "You aren't in this room." }), room.lastActiveAt);
        progress.closed += 1;
      } else {
        opened += 1;
        const { notes, read } = await this.room({ zip, folder, facts, room, user, signal, ask: { files: unread.files < GIVE_UP_AFTER, rest: unread.rest < GIVE_UP_AFTER } });
        unread.files = read.files ? 0 : unread.files + 1;
        unread.rest = read.rest ? 0 : unread.rest + 1;
        if (notes.length > 0) {
          incomplete.push({ id: room.id, name: room.name, notes });
          progress.incomplete += 1;
        }
      }
      progress.done += 1;
    }
    await zip.add(paths.file("README.txt"), exportReadme({ org: org.name, by: user.name, at: started, opened, closed, incomplete }), started);
    await zip.finish();
  }

  /** Null when they may open the room. Otherwise why not, where there's more to say than that they aren't in it; "gone" when it has just been deleted. */
  private async refusal(roomId: string, userId: string): Promise<{ why: string | null } | "gone" | null> {
    try {
      await this.rooms.require(roomId, userId, "room.view");
      return null;
    } catch (error) {
      if (error instanceof ForbiddenException) return { why: error.message };
      if (!(error instanceof NotFoundException)) throw error;
      return (await this.roomRows.findById(roomId)) ? { why: null } : "gone";
    }
  }

  private async *roomsOf(orgId: string): AsyncGenerator<RoomRow> {
    const { rooms } = schema;
    for (let after = ""; ; ) {
      const page = await this.db
        .select({ id: rooms.id, name: rooms.name, kind: rooms.kind, createdAt: rooms.createdAt, lastActiveAt: rooms.lastActiveAt })
        .from(rooms)
        .where(and(eq(rooms.orgId, orgId), gt(rooms.id, after)))
        .orderBy(asc(rooms.id))
        .limit(PAGE);
      yield* page;
      if (page.length < PAGE) return;
      after = page.at(-1)!.id;
    }
  }

  private async organisation(org: { id: string; name: string; slug: string; createdAt: Date }, user: Person, at: Date) {
    const { member, orgAi, orgScim, orgSso, orgSsoDomains, scimGroup, scimGroupMember, scimUser, usageDaily, user: people, webhooks } = schema;
    const month = sql<string>`to_char(${usageDaily.day}, 'YYYY-MM')`;
    const [members, policy, [ai], [sso], ssoDomains, [directory], known, groups, hooks, usage] = await Promise.all([
      this.db.select({ id: people.id, name: people.name, email: people.email, role: member.role, since: member.createdAt }).from(member).innerJoin(people, eq(member.userId, people.id)).where(eq(member.organizationId, org.id)).orderBy(asc(member.createdAt), asc(people.id)),
      this.policies.of(org.id),
      this.db.select({ provider: orgAi.provider, model: orgAi.model, completeModel: orgAi.completeModel }).from(orgAi).where(eq(orgAi.orgId, org.id)).limit(1),
      this.db
        .select({ name: orgSso.name, issuer: orgSso.issuer, clientId: orgSso.clientId, membersUseItOnly: orgSso.required, signInAgainAfterHours: orgSso.sessionHours })
        .from(orgSso)
        .where(eq(orgSso.orgId, org.id))
        .limit(1),
      this.db.select({ domain: orgSsoDomains.domain, provedAt: orgSsoDomains.verifiedAt, joinWithoutInvitation: orgSsoDomains.joinable }).from(orgSsoDomains).where(eq(orgSsoDomains.orgId, org.id)).orderBy(asc(orgSsoDomains.domain)),
      this.db.select({ connectedAt: orgScim.createdAt, adminGroupId: orgScim.adminGroupId }).from(orgScim).where(eq(orgScim.orgId, org.id)).limit(1),
      this.db.select({ member: scimUser.userId, userName: scimUser.userName, email: scimUser.primaryEmail, name: scimUser.displayName, active: scimUser.active, since: scimUser.createdAt }).from(scimUser).where(eq(scimUser.provisioningDomainId, org.id)).orderBy(asc(scimUser.userName)),
      this.db
        .select({ id: scimGroup.id, name: scimGroup.displayName, people: sql<string[]>`coalesce(array_agg(${scimUser.userName} order by ${scimUser.userName}) filter (where ${scimUser.id} is not null), '{}')` })
        .from(scimGroup)
        .leftJoin(scimGroupMember, eq(scimGroupMember.groupId, scimGroup.id))
        .leftJoin(scimUser, eq(scimUser.id, scimGroupMember.scimUserId))
        .where(eq(scimGroup.provisioningDomainId, org.id))
        .groupBy(scimGroup.id)
        .orderBy(asc(scimGroup.displayName)),
      this.db.select({ url: webhooks.url, events: webhooks.events, active: webhooks.active, description: webhooks.description, since: webhooks.createdAt }).from(webhooks).where(eq(webhooks.orgId, org.id)).orderBy(asc(webhooks.createdAt)),
      this.db
        .select({ month, kind: usageDaily.kind, count: sql<string>`sum(${usageDaily.count})`, ms: sql<string>`sum(${usageDaily.ms})`, tokens: sql<string>`sum(${usageDaily.tokens})` })
        .from(usageDaily)
        .where(eq(usageDaily.orgId, org.id))
        .groupBy(month, usageDaily.kind)
        .orderBy(month, usageDaily.kind),
    ]);
    return {
      name: org.name,
      slug: org.slug,
      id: org.id,
      createdAt: org.createdAt,
      exported: { at, by: { id: user.id, name: user.name } },
      members,
      policies: policy,
      aiAccount: ai ?? null,
      singleSignOn: sso || ssoDomains.length ? { provider: sso ?? null, domains: ssoDomains } : null,
      companyDirectory: directory ? { connectedAt: directory.connectedAt, adminsAreTheGroup: groups.find((group) => group.id === directory.adminGroupId)?.name ?? null, people: known, groups: groups.map(({ name, people }) => ({ name, people })) } : null,
      webhooks: hooks.map(({ url, ...hook }) => ({ address: webhookAddress(this.handle.vault.readText("webhook-url", org.id, url, "")), ...hook })),
      // Months in UTC. "sandbox" is how long sandboxes were up; "ai-code" is the model called from code and automations.
      usageByMonth: usage.map((row) => ({ month: row.month, kind: row.kind, count: Number(row.count), seconds: Math.round(Number(row.ms) / 1000), tokens: Number(row.tokens) })),
    };
  }

  private async *auditLog(orgId: string): AsyncGenerator<string> {
    yield auditCsv([]);
    for (let before: string | undefined; ; ) {
      const page = await auditItems(this.db, orgId, [before ? lt(schema.auditEvents.id, before) : undefined], PAGE);
      yield page.map(auditCsvRow).join("");
      if (page.length < PAGE) return;
      before = page.at(-1)!.id;
    }
  }

  /** One room they may open. Whatever can't be read is noted, and the rest carries on: only the zip itself failing stops the export. */
  private async room(job: { zip: ZipWriter; folder: string; facts: object; room: RoomRow; user: Person; signal: AbortSignal; ask: Record<"files" | "rest", boolean> }): Promise<{ notes: string[]; read: Record<"files" | "rest", boolean> }> {
    const { zip, folder, facts, room, user, signal, ask } = job;
    const notes: string[] = [];
    const paths = new ZipPaths();
    const failed = (what: string, error: unknown) => {
      if (signal.aborted) throw new Stopped();
      notes.push(what);
      this.logger.warn(`export of room ${room.id}: ${what} ${String(error)}`);
    };
    await zip.add(`${folder}chat.json`, this.chat(room.id, (error) => failed("Its chat stopped part of the way.", error)), room.lastActiveAt);
    if (room.kind === "interview") {
      const interview = await this.interviews.forRoom(room.id, user.id).then(exportedInterview, (error: unknown) => (failed("The interview couldn't be read.", error), null));
      if (interview) await zip.add(`${folder}interview.json`, json(interview), room.lastActiveAt);
    }

    const leftOut: LeftOut[] = [];
    const renamed: Array<{ from: string; to: string }> = [];
    let files = 0;
    let filesRead = false;
    if (!ask.files) notes.push("Its files weren't read: the service that has them wasn't answering.");
    else {
      try {
        for await (const file of this.files(room.id, user, signal)) {
          filesRead = true;
          if (!file) continue;
          if ("why" in file) {
            leftOut.push(file);
            continue;
          }
          const to = paths.file(file.path);
          if (to !== file.path) renamed.push({ from: file.path, to });
          files += 1;
          // Not caught below: an error here is the zip's.
          await zip.add(`${folder}files/${to}`, file.data, room.lastActiveAt).catch((error: unknown) => {
            throw new ZipFailed(error);
          });
        }
      } catch (error) {
        if (error instanceof ZipFailed) throw error.cause;
        filesRead = error instanceof NoLongerOpen;
        failed(error instanceof NoLongerOpen ? "You could no longer open it part of the way, so the rest of its files aren't here." : files > 0 ? "Its files stopped part of the way." : "Its files couldn't be read.", error);
      }
    }
    let restRead = false;
    if (ask.rest) restRead = await this.rest({ zip, folder, room, user, signal, notes, failed });
    else notes.push("Its pages, drawings, tasks and the rest weren't read: the service that has them wasn't answering.");
    if (leftOut.length > 0) notes.push(leftOut.length === 1 ? `1 file was left out: ${leftOut[0]!.path} (${leftOut[0]!.why}).` : `${leftOut.length.toLocaleString("en")} files were left out. room.json says which.`);

    const about = await this.about(room.id, user.id).catch((error: unknown) => (failed("Its settings and members couldn't be read.", error), {}));
    const some = <T>(list: T[]) => ({ [list.length > MOST_LISTED ? `first${MOST_LISTED}` : "which"]: list.slice(0, MOST_LISTED) });
    await zip.add(
      `${folder}room.json`,
      json({
        ...facts,
        inFull: true,
        ...about,
        files: { count: files, ...(leftOut.length > 0 && { leftOut: { count: leftOut.length, ...some(leftOut) } }), ...(renamed.length > 0 && { renamed: { count: renamed.length, ...some(renamed) } }) },
        ...(notes.length > 0 && { notes }),
      }),
      room.lastActiveAt,
    );
    return { notes, read: { files: filesRead, rest: restRead } };
  }

  /** Its pages, drawings, tasks and whatever else the room's tools keep, beside its files. False if none of it could be asked for. */
  private async rest(job: { zip: ZipWriter; folder: string; room: RoomRow; user: Person; signal: AbortSignal; notes: string[]; failed: (what: string, error: unknown) => void }): Promise<boolean> {
    const { zip, folder, room, user, signal, notes, failed } = job;
    const paths = new ZipPaths();
    let pieces = 0;
    try {
      for await (const piece of this.collab.takeOut(room.id, signal)) {
        if (pieces % ASK_EVERY === 0 && (await this.refusal(room.id, user.id))) throw new NoLongerOpen();
        pieces += 1;
        if ("problem" in piece) notes.push(piece.problem);
        else
          await zip.add(`${folder}${paths.file(piece.path)}`, piece.text, room.lastActiveAt).catch((error: unknown) => {
            throw new ZipFailed(error);
          });
      }
      return true;
    } catch (error) {
      if (error instanceof ZipFailed) throw error.cause;
      const closed = error instanceof NoLongerOpen;
      failed(closed ? "You could no longer open it part of the way, so the rest of it isn't here." : `Its pages, drawings, tasks and the rest ${pieces > 0 ? "stopped part of the way" : "couldn't be read"}.`, error);
      return closed;
    }
  }

  /** What the room's own page shows of it. A room's settings also hold its connections, variables and hooks, so nothing is taken from them as they are. */
  private async about(roomId: string, userId: string) {
    const { roomRepos } = schema;
    const [summary, members, [repo]] = await Promise.all([
      this.rooms.get(roomId, userId),
      this.rooms.members(roomId, userId),
      this.db.select({ owner: roomRepos.owner, name: roomRepos.name, branch: roomRepos.branch, commit: roomRepos.commitSha }).from(roomRepos).where(eq(roomRepos.roomId, roomId)).limit(1),
    ]);
    const { description, templateId, visibility, joinPolicy, role, forkedFrom } = summary;
    return {
      settings: { description, templateId, visibility, joinPolicy, forkedFrom, repository: repo ?? null },
      yourRole: role,
      members: members.map((member) => ({ id: member.id, name: member.name, role: member.role })),
    };
  }

  /** The chat, a page at a time. If it stops, what there is still reads as JSON and says it isn't all. */
  private async *chat(roomId: string, failed: (error: unknown) => void): AsyncGenerator<string> {
    yield '{\n"messages": [';
    let first = true;
    let complete = true;
    for (let after = "00000000-0000-0000-0000-000000000000"; ; ) {
      let page: Awaited<ReturnType<MessagesService["list"]>>;
      try {
        page = (await this.messages.list(roomId, { after, limit: PAGE })).reverse();
      } catch (error) {
        failed(error);
        complete = false;
        break;
      }
      for (const { id, createdAt, author, kind, body } of page) {
        yield `${first ? "" : ","}\n${JSON.stringify({ id, at: createdAt, from: author && { id: author.id, name: author.name }, kind, text: body })}`;
        first = false;
      }
      if (page.length < PAGE) break;
      after = page.at(-1)!.id;
    }
    yield `\n],\n"complete": ${complete}\n}\n`;
  }

  /** The room's files as they are in the editor. Null says only that a page came, for a room with none. */
  private async *files(roomId: string, user: Person, signal: AbortSignal): AsyncGenerator<{ path: string; data: string | Uint8Array } | LeftOut | null> {
    let after: string | undefined;
    do {
      // Asked again for each page: a long room can outlast someone's place in it.
      if (await this.refusal(roomId, user.id)) throw new NoLongerOpen();
      const page = await this.runner.exportFiles(roomId, after, user, AbortSignal.any([signal, AbortSignal.timeout(FILES_WITHIN_MS)]));
      yield null;
      for (const file of page.files) {
        if (file.text !== undefined) yield { path: file.path, data: file.text };
        else if (!file.blob) yield { path: file.path, why: "it's too large" };
        else if (!this.stored) yield { path: file.path, why: "binary files aren't set up on this server" };
        else {
          const bytes = await this.stored.get(blobKey(roomId, file.blob)).then((object) => object?.body ?? null, () => undefined);
          if (signal.aborted) throw new Stopped();
          yield bytes ? { path: file.path, data: bytes } : { path: file.path, why: bytes === null ? "its contents are no longer stored" : "its contents couldn't be read" };
        }
      }
      after = page.next ?? undefined;
    } while (after !== undefined);
  }
}

class NoLongerOpen extends Error {}
class ZipFailed extends Error {
  constructor(cause: unknown) {
    super("The zip couldn't be written.", { cause });
  }
}
