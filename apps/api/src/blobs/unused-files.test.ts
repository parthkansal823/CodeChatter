import type { Redis } from "ioredis";
import { beforeEach, describe, expect, it } from "vitest";

import { letGoOfUnused, seeHashes } from "./unused-files.js";
import { UnusedMarks } from "./unused-marks.js";

const DAY = 24 * 60 * 60_000;
const KEEP = 30 * DAY;
const ROOM = "ABC123";
const hash = (letter: string) => letter.repeat(64);
const [A, B, C] = [hash("a"), hash("b"), hash("c")];

describe("hashes in what's saved", () => {
  const left = (text: string | Uint8Array, ...hashes: string[]) => {
    const unseen = new Set(hashes);
    seeHashes(typeof text === "string" ? Buffer.from(text, "latin1") : text, unseen);
    return [...unseen];
  };

  it("are found between other bytes", () => {
    expect(left(`\x01\x00sha256w@${A}\x04size}\x05`, A, B)).toEqual([B]);
  });

  it("are found where one text follows another with nothing between", () => {
    expect(left(`0f${B}${A}9e`, A, B, C)).toEqual([C]);
  });

  it("aren't found in part, or in capitals", () => {
    expect(left(`${A.slice(1)} ${B.toUpperCase()}`, A, B)).toEqual([A, B]);
  });

  it("are looked for only in the bytes given, not in the rest of their buffer", () => {
    const whole = Buffer.from(`${A} ${B}`);
    expect(left(whole.subarray(0, 64), A, B)).toEqual([B]);
  });
});

/** As much of Valkey as the marks use. */
class FakeRedis {
  readonly hashes = new Map<string, Map<string, string>>();
  readonly keys = new Set<string>();
  hgetall = async (key: string) => Object.fromEntries(this.hashes.get(key) ?? []);
  hset = async (key: string, fields: Record<string, number>) => {
    const to = this.hashes.get(key) ?? new Map<string, string>();
    for (const [field, value] of Object.entries(fields)) to.set(field, String(value));
    this.hashes.set(key, to);
  };
  hdel = async (key: string, ...fields: string[]) => fields.filter((field) => this.hashes.get(key)?.delete(field)).length;
  expire = async () => 1;
  set = async (key: string) => void this.keys.add(key);
  del = async (key: string) => void this.keys.delete(key);
  exists = async (key: string) => Number(this.keys.has(key));
}

describe("a room's unused files", () => {
  let stored: Set<string>;
  let named: Set<string>;
  let redis: FakeRedis;
  let marks: UnusedMarks;
  let deleting: (hash: string) => Promise<void> | void;
  beforeEach(() => {
    stored = new Set([A, B]);
    named = new Set([A]);
    redis = new FakeRedis();
    marks = new UnusedMarks(redis as unknown as Redis);
    deleting = () => {};
  });
  const files = {
    hashesOf: async () => [...stored],
    deleteFile: async (_: string, one: string) => {
      await deleting(one);
      stored.delete(one);
    },
  };
  const unnamed = async (_: string, hashes: readonly string[]) => new Set(hashes.filter((one) => !named.has(one)));
  const sweep = (days: number, ask = unnamed) => letGoOfUnused(ROOM, { files, marks, unnamed: ask }, KEEP, days * DAY);

  it("go once nothing has named them for long enough", async () => {
    expect(await sweep(0)).toEqual([]);
    expect(await sweep(29)).toEqual([]);
    expect([...stored]).toEqual([A, B]);
    expect(await sweep(30)).toEqual([B]);
    expect([...stored]).toEqual([A]);
    expect(await sweep(90)).toEqual([]);
  });

  it("start waiting again if they were used in between", async () => {
    await sweep(0);
    named.add(B);
    await sweep(20);
    named.delete(B);
    expect(await sweep(31)).toEqual([]);
    expect(await sweep(60)).toEqual([]);
    expect(await sweep(61)).toEqual([B]);
  });

  it("stay when they're named just before they'd go", async () => {
    await sweep(0);
    let looks = 0;
    const ask = async (room: string, hashes: readonly string[]) => ((looks += 1) === 1 ? unnamed(room, hashes) : new Set<string>());
    expect(await sweep(31, ask)).toEqual([]);
    expect(stored.has(B)).toBe(true);
  });

  it("stay when what's saved can't be read", async () => {
    await sweep(0);
    await expect(sweep(31, async () => Promise.reject(new Error("a key this server doesn't have")))).rejects.toThrow("key");
    expect(stored.size).toBe(2);
  });

  it("stay when someone stores the same bytes again, whichever comes first", async () => {
    await sweep(0);
    // Stored again after the last look, before the claim.
    const ask = async (room: string, hashes: readonly string[]) => {
      const answer = await unnamed(room, hashes);
      if (hashes.length === 1) await marks.using(ROOM, B);
      return answer;
    };
    expect(await sweep(31, ask)).toEqual([]);

    // Stored again while it's being deleted: it waits, then finds it gone and puts it back.
    await sweep(40);
    let found: boolean | undefined;
    let upload: Promise<void> | undefined;
    deleting = async () => {
      upload = marks.using(ROOM, B).then(() => {
        found = stored.has(B);
        stored.add(B);
      });
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(found).toBeUndefined();
    };
    expect(await sweep(71)).toEqual([B]);
    await upload;
    expect(found).toBe(false);
    expect(stored.has(B)).toBe(true);
    expect(redis.keys.size).toBe(0);
  });

  it("let the next upload go on when a deletion fails", async () => {
    await sweep(0);
    deleting = () => Promise.reject(new Error("the store is away"));
    await expect(sweep(31)).rejects.toThrow("away");
    expect(redis.keys.size).toBe(0);
    deleting = () => {};
    // Its mark is gone, so it waits its time again.
    expect(await sweep(32)).toEqual([]);
    expect(await sweep(62)).toEqual([B]);
  });
});
