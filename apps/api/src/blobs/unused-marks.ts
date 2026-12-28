import type { Redis } from "ioredis";
import { setTimeout as sleep } from "node:timers/promises";

/** Longer than the store takes to answer, or to give up. */
const CLAIM_MS = 60_000;
const FORGET_SECONDS = 400 * 24 * 60 * 60;

/**
 * Since when each stored file of a room has been unused, in Valkey: losing it only starts the wait again.
 *
 * It also keeps one from being deleted just as someone uploads the same bytes again, which are then found there and not stored twice. Whoever stores a file
 * takes its mark away and then waits for a claim on it to end; whoever deletes one claims it first, and only goes on if the mark was still there. So either
 * the deletion doesn't happen, or the upload sees that the file has gone.
 */
export class UnusedMarks {
  constructor(private readonly redis: Redis) {}

  async of(roomId: string): Promise<Map<string, number>> {
    return new Map(Object.entries(await this.redis.hgetall(marksOf(roomId))).map(([hash, since]) => [hash, Number(since)]));
  }

  async set(roomId: string, hashes: readonly string[], now: number): Promise<void> {
    if (hashes.length === 0) return;
    await this.redis.hset(marksOf(roomId), Object.fromEntries(hashes.map((hash) => [hash, now])));
    await this.redis.expire(marksOf(roomId), FORGET_SECONDS);
  }

  async clear(roomId: string, hashes: readonly string[]): Promise<void> {
    if (hashes.length > 0) await this.redis.hdel(marksOf(roomId), ...hashes);
  }

  /** True if it may be deleted: nobody has stored it again since it was marked. */
  async claim(roomId: string, hash: string): Promise<boolean> {
    await this.redis.set(claimOf(roomId, hash), "1", "PX", CLAIM_MS);
    return (await this.redis.hdel(marksOf(roomId), hash)) === 1;
  }

  async release(roomId: string, hash: string): Promise<void> {
    await this.redis.del(claimOf(roomId, hash));
  }

  /** Before looking whether a file is there already, for someone who's about to use it. */
  async using(roomId: string, hash: string): Promise<void> {
    await this.redis.hdel(marksOf(roomId), hash);
    while (await this.redis.exists(claimOf(roomId, hash))) await sleep(100);
  }
}

const marksOf = (roomId: string) => `files:unused:${roomId}`;
const claimOf = (roomId: string, hash: string) => `files:going:${roomId}:${hash}`;
