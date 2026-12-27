import type { ObjectStore } from "@codechatter/auth/s3";
import { Vault, VaultError, type DbHandle } from "@codechatter/db";
import { beforeEach, describe, expect, it } from "vitest";

import { resealFiles } from "../vault/reseal-files.js";
import { RoomFiles } from "./room-files.js";

const NEW = "a".repeat(40);
const OLD = "b".repeat(40);
const PNG = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.from("a picture of the office ".repeat(40))]);
const [KEY, OTHER, CLIP] = ["rooms/ABC123/one", "rooms/XYZ789/one", "rooms/ABC123/recordings/i1/webcam/c1"];

/** The store, in memory. */
const objects = new Map<string, { body: Buffer; contentType: string; modified: Date }>();
let reads: string[] = [];
let away = false;
const store = {
  put: async (key: string, body: Uint8Array, contentType: string) => void objects.set(key, { body: Buffer.from(body), contentType, modified: new Date() }),
  get: async (key: string) => objects.get(key) ?? null,
  head: async (key: string) => (objects.has(key) ? { size: 1, contentType: "" } : null),
  start: async (key: string, bytes: number) => {
    if (away) throw new Error("the store is away");
    reads.push(key);
    return objects.get(key)?.body.subarray(0, bytes) ?? null;
  },
  delete: async (key: string) => void objects.delete(key),
  async *pages() {
    for (const [key, { modified }] of [...objects]) yield { objects: [{ key, modified }], prefixes: [] };
  },
} as unknown as ObjectStore;
const files = (dataKey = "") => new RoomFiles(store, new Vault(dataKey));

/** Postgres, as far as it's asked: which rooms there are, and holding a recording's row while `meanwhile` happens. */
const held: string[] = [];
const postgres = (meanwhile = () => {}) =>
  Object.assign((first: unknown, ids?: string[]) => (Array.isArray(first) && "raw" in first ? ids!.filter((id) => id !== "THEIRS").map((id) => ({ id })) : first), {
    begin: async (work: (tx: unknown) => Promise<unknown>) =>
      work(async (_: TemplateStringsArray, key: string) => {
        held.push(key);
        meanwhile();
      }),
  }) as unknown as DbHandle["sql"];
const sql = postgres();
const failures: string[] = [];
const again = (dataKey: string, since: Date | null = null) => resealFiles(sql, files(dataKey), new Vault(dataKey).ids[0]!, since, () => false, (key) => failures.push(key));

beforeEach(() => {
  objects.clear();
  away = false;
  reads = [];
  held.length = failures.length = 0;
});

describe("rooms' files in the object store", () => {
  it("are sealed there, and come back as they were", async () => {
    for (const bytes of [PNG, Buffer.alloc(0), Buffer.from("\0\0CC and more than forty-one bytes of something else")]) {
      await files(NEW).put(KEY, bytes, "image/png");
      expect(objects.get(KEY)!.body.includes("office")).toBe(false);
      expect(await files(NEW).get(KEY)).toEqual({ body: bytes, contentType: "image/png" });
    }
    expect(await files(NEW).get("rooms/ABC123/none")).toBeNull();
  });

  it("don't open under another name, or changed", async () => {
    await files(NEW).put(KEY, PNG, "image/png");
    objects.set(OTHER, objects.get(KEY)!);
    await expect(files(NEW).get(OTHER)).rejects.toThrow(VaultError);
    objects.get(KEY)!.body[60]! ^= 1;
    await expect(files(NEW).get(KEY)).rejects.toThrow(VaultError);
  });

  it("are copied to open in the other room, and those that don't exist are named", async () => {
    await files(NEW).put(KEY, PNG, "image/png");
    const gone = { from: "rooms/ABC123/none", to: "rooms/XYZ789/none" };
    expect(await files(NEW).copy([{ from: KEY, to: OTHER }, gone])).toEqual([gone]);
    expect((await files(NEW).get(OTHER))!.body).toEqual(PNG);
  });
});

describe("sealing files again", () => {
  it("takes what's from before there was a key, and from an older one, and leaves the rest", async () => {
    await files().put(KEY, PNG, "image/png");
    await files(OLD).put(OTHER, PNG, "image/jpeg");
    await files(NEW).put("rooms/ABC123/two", PNG, "image/png");
    const kept = objects.get("rooms/ABC123/two")!.body;
    expect(await again(`${NEW},${OLD}`)).toEqual({ sealed: 2, unreadable: 0, done: true });
    expect(await files(NEW).get(KEY)).toEqual({ body: PNG, contentType: "image/png" });
    expect(await files(NEW).get(OTHER)).toEqual({ body: PNG, contentType: "image/jpeg" });
    expect(objects.get("rooms/ABC123/two")!.body).toBe(kept);
    expect(await again(NEW)).toEqual({ sealed: 0, unreadable: 0, done: true });
  });

  it("only looks at what's newer than the last time, with a day to spare", async () => {
    await files().put(KEY, PNG, "image/png");
    objects.get(KEY)!.modified = new Date("2026-01-01T00:00:00Z");
    await again(NEW, new Date("2026-01-03T00:00:00Z"));
    expect(reads).toEqual([]);
    await again(NEW, new Date("2026-01-01T12:00:00Z"));
    expect(reads).toEqual([KEY]);
  });

  it("holds a recording's row meanwhile, so one that's being deleted doesn't come back", async () => {
    await files().put(CLIP, PNG, "video/webm");
    await again(NEW);
    expect(held).toEqual([CLIP]);
    expect((await files(NEW).get(CLIP))!.body).toEqual(PNG);
    // Deleted between being listed and being read.
    await files().put(CLIP, PNG, "video/webm");
    await resealFiles(postgres(() => objects.delete(CLIP)), files(NEW), new Vault(NEW).ids[0]!, null, () => false, () => {});
    expect(objects.has(CLIP)).toBe(false);
  });

  it("leaves another installation's files in the same bucket alone", async () => {
    await files().put("rooms/THEIRS/one", PNG, "image/png");
    expect(await again(NEW)).toEqual({ sealed: 0, unreadable: 0, done: true });
    expect(objects.get("rooms/THEIRS/one")!.body).toEqual(PNG);
  });

  it("isn't done while one can't be reached, and leaves one it has no key for", async () => {
    await files(OLD).put(KEY, PNG, "image/png");
    expect(await again(NEW)).toEqual({ sealed: 0, unreadable: 1, done: true });
    expect((await files(OLD).get(KEY))!.body).toEqual(PNG);
    away = true;
    expect(await again(NEW)).toEqual({ sealed: 0, unreadable: 0, done: false });
    expect(failures).toEqual([KEY, KEY]);
  });
});
