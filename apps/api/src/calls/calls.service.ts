/** A room's call on LiveKit: tokens to join it, and taking out whoever may no longer be in it. */
import type { CallJoin, RoomAccessChange } from "@codechatter/contracts";
import { Inject, Injectable, Logger, ServiceUnavailableException, type OnModuleDestroy } from "@nestjs/common";
import type { Redis } from "ioredis";
import { createHash } from "node:crypto";

import type { Env } from "../config/env.js";
import { ENV, VALKEY } from "../infra/tokens.js";
import { RoomsService } from "../rooms/rooms.service.js";
import { livekitAdminToken, livekitToken } from "./livekit-token.js";

/** The dev stack's LiveKit (infra/livekit/livekit.dev.yaml), used when .env names none outside production. */
const DEV_KEY = "codechatter-dev";
const DEV_SECRET = "codechatter-dev-livekit-secret-not-for-production";
/**
 * LiveKit checks a token only when someone connects, and hands connected people fresh ones to
 * reconnect with, which last as long. So it only has to last until the browser connects.
 */
const JOIN_TOKEN_SECONDS = 10 * 60;
/** Someone taken out may still have a token that works. They're looked for this often until it can't. */
const LOOK_AGAIN_MS = 15_000;
/** As long as a sign-in lasts. */
const REMEMBER_SECONDS = 30 * 24 * 60 * 60;
const callName = (roomId: string) => `room-${roomId}`;
/** Which sign-in someone joined with, as the others in the call may see it. */
const signInOf = (sessionId: string) => createHash("sha256").update(`call ${sessionId}`).digest("hex").slice(0, 24);
const callsOf = (signIn: string) => `calls:${signIn}`;

type Participant = { identity: string; attributes?: Record<string, string> };
type KeptOut = { roomId: string; mustGo: (participant: Participant) => Promise<boolean>; until: number };

@Injectable()
export class CallsService implements OnModuleDestroy {
  private readonly logger = new Logger(CallsService.name);
  private readonly config: { url: string; key: string; secret: string } | null;
  private readonly keptOut = new Map<string, KeptOut>();
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor(
    @Inject(ENV) env: Env,
    private readonly rooms: RoomsService,
    @Inject(VALKEY) private readonly redis: Redis,
  ) {
    const dev = env.NODE_ENV !== "production";
    const url = env.LIVEKIT_URL || (dev ? `${env.APP_URL.replace(/^http/, "ws")}/livekit` : "");
    const key = env.LIVEKIT_API_KEY || (dev ? DEV_KEY : "");
    const secret = env.LIVEKIT_API_SECRET || (dev ? DEV_SECRET : "");
    this.config = url && key && secret ? { url, key, secret } : null;
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  async join(roomId: string, user: { id: string; name: string }, sessionId: string): Promise<CallJoin> {
    if (!this.config) throw new ServiceUnavailableException("Calls aren't set up on this server (LIVEKIT_URL, LIVEKIT_API_KEY and LIVEKIT_API_SECRET).");
    const room = callName(roomId);
    const signIn = signInOf(sessionId);
    // LiveKit knows a person, not a sign-in, so which calls this one is in is remembered for when it ends.
    await this.redis.multi().sadd(callsOf(signIn), roomId).expire(callsOf(signIn), REMEMBER_SECONDS).exec();
    const token = livekitToken({
      apiKey: this.config.key,
      apiSecret: this.config.secret,
      identity: user.id,
      name: user.name,
      room,
      canPublish: true,
      attributes: { signIn },
      ttlSeconds: JOIN_TOKEN_SECONDS,
    });
    return { url: this.config.url, token, room };
  }

  /** Whoever's in the call and may no longer talk in the room leaves it (joining takes `room.chat`). */
  async recheck({ roomId, userId }: RoomAccessChange): Promise<void> {
    if (!this.config) return;
    const mayTalk = (identity: string) =>
      this.rooms.require(roomId, identity, "room.chat").then(
        () => true,
        () => false,
      );
    if (userId && (await mayTalk(userId))) return;
    await this.keepOut(`${roomId} ${userId ?? "everyone"}`, roomId, async ({ identity }) => (!userId || identity === userId) && !(await mayTalk(identity)));
  }

  /** That sign-in ended: it leaves the calls it's in. The same person joining with another one stays. */
  async sessionEnded(sessionId: string): Promise<void> {
    if (!this.config) return;
    const signIn = signInOf(sessionId);
    const roomIds = await this.redis.smembers(callsOf(signIn));
    if (!roomIds.length) return;
    // Every API hears this and looks, so it isn't deleted here.
    await this.redis.expire(callsOf(signIn), JOIN_TOKEN_SECONDS);
    await Promise.all(roomIds.map((roomId) => this.keepOut(`${roomId} ${signIn}`, roomId, async ({ attributes }) => attributes?.signIn === signIn)));
  }

  /** Takes out whoever must go now, and again if they come back while a token they had would still let them. */
  private async keepOut(key: string, roomId: string, mustGo: KeptOut["mustGo"]): Promise<void> {
    const one: KeptOut = { roomId, mustGo, until: Date.now() + JOIN_TOKEN_SECONDS * 1000 + LOOK_AGAIN_MS };
    this.keptOut.set(key, one);
    this.timer ??= setInterval(() => void this.lookAgain(), LOOK_AGAIN_MS).unref();
    await this.takeOut(one);
  }

  private async lookAgain(): Promise<void> {
    for (const [key, one] of this.keptOut) {
      if (one.until < Date.now()) this.keptOut.delete(key);
      else await this.takeOut(one).catch((error: unknown) => this.logger.warn(`looking for someone taken out of a call: ${String(error)}`));
    }
    if (this.keptOut.size) return;
    clearInterval(this.timer);
    this.timer = undefined;
  }

  private async takeOut({ roomId, mustGo }: KeptOut): Promise<void> {
    const answer = (await this.twirp(roomId, "ListParticipants", { room: callName(roomId) })) as { participants?: Participant[] } | null;
    await Promise.all(
      (answer?.participants ?? []).map(async (participant) => {
        if (await mustGo(participant)) await this.twirp(roomId, "RemoveParticipant", { room: callName(roomId), identity: participant.identity });
      }),
    );
  }

  /** LiveKit's server API. Null when there's no such call, or no such person in it. */
  private async twirp(roomId: string, method: string, body: object): Promise<unknown> {
    const { url, key, secret } = this.config!;
    const response = await fetch(`${url.replace(/^ws/, "http").replace(/\/$/, "")}/twirp/livekit.RoomService/${method}`, {
      method: "POST",
      headers: { authorization: `Bearer ${livekitAdminToken({ apiKey: key, apiSecret: secret, room: callName(roomId) })}`, "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(5000),
    });
    if (response.status === 404) return null;
    if (!response.ok) {
      this.logger.warn(`LiveKit ${method} answered ${response.status}`);
      return null;
    }
    return response.json();
  }
}
