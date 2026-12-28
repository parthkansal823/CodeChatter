/**
 * Links to an Android app that a build made in a room, to get it onto a phone: the phone isn't signed in, so whoever has the link can download the app.
 * That's why it's short-lived, and works only while the person who made it may still run code in the room.
 */
import { APP_LINK_MINUTES, type AndroidAppLink, type PublicPages } from "@codechatter/contracts";
import { schema, type DbHandle } from "@codechatter/db";
import { ForbiddenException, Inject, Injectable } from "@nestjs/common";
import { eq } from "drizzle-orm";
import type { Redis } from "ioredis";
import { createHash, randomBytes } from "node:crypto";

import { isBanned } from "../admin/admin-policy.js";
import { DB, VALKEY } from "../infra/tokens.js";
import { PublishedService } from "../published/published.service.js";
import { RoomsService } from "../rooms/rooms.service.js";
import { RunnerClient, type RunnerUser } from "../runner/runner.client.js";

const TOKEN = /^[A-Za-z0-9_-]{32}$/;
/** Only the link itself opens the app: what's kept can't be turned back into one. */
const keyOf = (token: string) => `app-link:${createHash("sha256").update(token).digest("hex")}`;

const WHY_NOT: Record<Exclude<PublicPages, "allowed">, string> = {
  interview: "An interview's room has no links for a phone. You can download the app here instead.",
  demo: "Rooms in the demo have no links for a phone. Make an account, and your own rooms will.",
  organisation: "The room's organisation doesn't allow public links. You can download the app here instead.",
};

type Kept = { roomId: string; userId: string; path: string };

@Injectable()
export class AppLinksService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(VALKEY) private readonly redis: Redis,
    private readonly rooms: RoomsService,
    private readonly published: PublishedService,
    private readonly runner: RunnerClient,
  ) {}

  /** The caller has checked that this person may run code here. */
  async make(roomId: string, user: RunnerUser, path: string): Promise<AndroidAppLink> {
    const pages = await this.published.pagesOf(roomId);
    if (pages !== "allowed") throw new ForbiddenException(WHY_NOT[pages ?? "organisation"]);
    const token = randomBytes(24).toString("base64url");
    const seconds = APP_LINK_MINUTES * 60;
    await this.redis.set(keyOf(token), JSON.stringify({ roomId, userId: user.id, path } satisfies Kept), "EX", seconds);
    return { path: `/api/apps/${token}`, expiresAt: new Date(Date.now() + seconds * 1000).toISOString() };
  }

  /** The app, as the runner sends it, or null for a link that opens nothing, whatever the reason. */
  async open(token: string): Promise<Response | null> {
    const found = TOKEN.test(token) ? await this.redis.get(keyOf(token)) : null;
    if (!found) return null;
    const { roomId, userId, path } = JSON.parse(found) as Kept;
    const user = await this.stillMay(roomId, userId);
    return user && this.runner.androidApp(roomId, path, user);
  }

  /** Whoever made it, unless they're banned, have left the room, or it has closed to the public since. */
  private async stillMay(roomId: string, userId: string): Promise<RunnerUser | null> {
    const { user } = schema;
    const [person] = await this.handle.db.select({ id: user.id, name: user.name, banned: user.banned, banExpires: user.banExpires }).from(user).where(eq(user.id, userId)).limit(1);
    if (!person || isBanned(person) || (await this.published.pagesOf(roomId)) !== "allowed") return null;
    const may = await this.rooms.require(roomId, userId, "code.run").then(() => true, () => false);
    return may ? { id: person.id, name: person.name } : null;
  }
}
