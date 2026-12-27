/** How many things of API Studio's one person has going at once, counted for every API instance together: what stays open, and forms being sent. */
import { HTTP_STUDIO_LIMITS, LIVE_LIMITS } from "@codechatter/contracts";
import { Inject, Injectable } from "@nestjs/common";
import type { Redis } from "ioredis";
import { randomUUID } from "node:crypto";

import { VALKEY } from "../infra/tokens.js";

const MOST = { open: LIVE_LIMITS.openPerPerson, upload: HTTP_STUDIO_LIMITS.uploadsAtOnce } as const;
/** A place is kept by renewing it. When its instance stops without giving it back, it's free again after this long. */
const HELD_MS = 45_000;
const RENEW_MS = 15_000;

@Injectable()
export class LiveSlots {
  constructor(@Inject(VALKEY) private readonly redis: Pick<Redis, "multi" | "zadd" | "zrem">) {}

  /** A place, as how to give it back; null when they have as many as they may. */
  async take(kind: keyof typeof MOST, userId: string): Promise<(() => void) | null> {
    const key = `http-studio:${kind}:${userId}`;
    const id = randomUUID();
    const now = Date.now();
    // In one go, so two asked for at the same moment can't both get the last place.
    const answers = await this.redis.multi().zremrangebyscore(key, 0, now).zadd(key, now + HELD_MS, id).zcard(key).pexpire(key, HELD_MS).exec();
    const free = () => void this.redis.zrem(key, id).catch(() => {});
    if (Number(answers?.[2]?.[1] ?? Infinity) > MOST[kind]) {
      free();
      return null;
    }
    const renewing = setInterval(() => {
      void this.redis.multi().zadd(key, Date.now() + HELD_MS, id).pexpire(key, HELD_MS).exec().catch(() => {});
    }, RENEW_MS);
    renewing.unref();
    return () => {
      clearInterval(renewing);
      free();
    };
  }
}
