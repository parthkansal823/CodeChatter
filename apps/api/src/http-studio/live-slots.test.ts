import { LIVE_LIMITS } from "@codechatter/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { LiveSlots } from "./live-slots.js";

/** The sorted sets of Valkey that places are kept in. */
function store() {
  const sets = new Map<string, Map<string, number>>();
  const set = (key: string) => sets.get(key) ?? sets.set(key, new Map()).get(key)!;
  const zadd = (key: string, score: number, id: string) => void set(key).set(id, score);
  const multi = () => {
    const answers: Array<[null, unknown]> = [];
    const chain = {
      zremrangebyscore: (key: string, _from: number, to: number) => (set(key).forEach((score, id) => score <= to && set(key).delete(id)), answers.push([null, 0]), chain),
      zadd: (key: string, score: number, id: string) => (zadd(key, score, id), answers.push([null, 1]), chain),
      zcard: (key: string) => (answers.push([null, set(key).size]), chain),
      pexpire: () => (answers.push([null, 1]), chain),
      exec: () => Promise.resolve(answers),
    };
    return chain;
  };
  return { multi, zadd, zrem: (key: string, id: string) => Promise.resolve(set(key).delete(id)) };
}

describe("LiveSlots", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  const fresh = (redis = store()) => new LiveSlots(redis as unknown as ConstructorParameters<typeof LiveSlots>[0]);

  it("gives each person so many places, and one back is one more", async () => {
    const slots = fresh();
    const held = await Promise.all(Array.from({ length: LIVE_LIMITS.openPerPerson }, () => slots.take("open", "ada")));
    expect(held.every(Boolean)).toBe(true);
    expect(await slots.take("open", "ada")).toBeNull();
    // Someone else's, and another kind, are counted apart.
    expect(await slots.take("open", "bob")).not.toBeNull();
    expect(await slots.take("upload", "ada")).not.toBeNull();
    held[0]!();
    expect(await slots.take("open", "ada")).not.toBeNull();
    expect(await slots.take("open", "ada")).toBeNull();
  });

  it("keeps a place for as long as it's held, and frees one whose server stopped", async () => {
    const redis = store();
    const slots = fresh(redis);
    for (let i = 1; i < LIVE_LIMITS.openPerPerson; i++) await slots.take("open", "ada");
    // Held by an instance that never comes back to renew it.
    redis.zadd("http-studio:open:ada", Date.now() + 45_000, "a server that stopped");
    expect(await slots.take("open", "ada")).toBeNull();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(await slots.take("open", "ada")).not.toBeNull();
    expect(await slots.take("open", "ada")).toBeNull();
  });
});
