import type { RoomRole } from "@codechatter/contracts";
import type { Redis } from "ioredis";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Env } from "../config/env.js";
import type { RoomsService } from "../rooms/rooms.service.js";
import { CallsService } from "./calls.service.js";

type Someone = { identity: string; attributes?: Record<string, string> };

/** The service with a LiveKit that has these people in its calls, and these who may talk in each room. */
function setup(roles: Record<string, RoomRole> = {}) {
  const calls = new Map<string, Someone[]>();
  const removed: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init: { body: string }) => {
    const { room, identity } = JSON.parse(init.body) as { room: string; identity?: string };
    if (url.endsWith("/ListParticipants")) return calls.has(room) ? Response.json({ participants: calls.get(room) }) : new Response("", { status: 404 });
    removed.push(`${room} ${identity}`);
    calls.set(room, (calls.get(room) ?? []).filter((one) => one.identity !== identity));
    return Response.json({});
  });
  const sets = new Map<string, Set<string>>();
  const redis = {
    multi: () => redis,
    sadd: (key: string, value: string) => (sets.set(key, (sets.get(key) ?? new Set()).add(value)), redis),
    expire: () => redis,
    exec: async () => [],
    smembers: async (key: string) => [...(sets.get(key) ?? [])],
  };
  const rooms = {
    require: async (_roomId: string, userId: string) => {
      if (!roles[userId]) throw new Error("no access");
      return { role: roles[userId] };
    },
  };
  const env = { NODE_ENV: "test", APP_URL: "http://localhost:8080" } as Env;
  const service = new CallsService(env, rooms as unknown as RoomsService, redis as unknown as Redis);
  /** What LiveKit learns from the token someone connects with. */
  const connect = async (roomId: string, id: string, sessionId: string) => {
    const { token, room } = await service.join(roomId, { id, name: id }, sessionId);
    const claims = JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString()) as { sub: string; attributes: Record<string, string> };
    const someone = { identity: claims.sub, attributes: claims.attributes };
    const enter = () => calls.set(room, [...(calls.get(room) ?? []).filter((one) => one.identity !== id), someone]);
    enter();
    return { enter, someone };
  };
  const inCall = (roomId: string) => (calls.get(`room-${roomId}`) ?? []).map((one) => one.identity);
  return { service, roles, removed, connect, inCall };
}

describe("who stays in a call", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("takes a sign-in that ended out of every call it's in, and nobody else", async () => {
    const { service, connect, inCall } = setup();
    await connect("ROOM01", "ana", "session-a");
    await connect("ROOM02", "ana", "session-a");
    await connect("ROOM01", "ben", "session-b");
    await service.sessionEnded("session-a");
    expect(inCall("ROOM01")).toEqual(["ben"]);
    expect(inCall("ROOM02")).toEqual([]);
    service.onModuleDestroy();
  });

  it("leaves the same person in when they've joined from another device", async () => {
    const { service, connect, inCall, removed } = setup();
    await connect("ROOM01", "ana", "lost-laptop");
    await connect("ROOM01", "ana", "phone");
    await service.sessionEnded("lost-laptop");
    expect(inCall("ROOM01")).toEqual(["ana"]);
    expect(removed).toEqual([]);
    service.onModuleDestroy();
  });

  it("takes them out again when they come back with a token they kept, until it has run out", async () => {
    const { service, connect, inCall } = setup();
    const { enter } = await connect("ROOM01", "ana", "session-a");
    await service.sessionEnded("session-a");
    for (const minute of [1, 5, 9]) {
      enter();
      await vi.advanceTimersByTimeAsync(minute === 1 ? 60_000 : 4 * 60_000);
      expect(inCall("ROOM01"), `after ${minute} minutes`).toEqual([]);
    }
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("takes out who may no longer talk in the room, and lets them back when they may", async () => {
    const { service, connect, inCall, roles } = setup({ ana: "editor", ben: "editor" });
    const ana = await connect("ROOM01", "ana", "session-a");
    await connect("ROOM01", "ben", "session-b");
    delete roles.ana;
    await service.recheck({ roomId: "ROOM01", userId: "ana" });
    expect(inCall("ROOM01")).toEqual(["ben"]);
    ana.enter();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(inCall("ROOM01")).toEqual(["ben"]);
    roles.ana = "editor";
    ana.enter();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(inCall("ROOM01").sort()).toEqual(["ana", "ben"]);
    service.onModuleDestroy();
  });

  it("asks LiveKit nothing when a role changes to one that may still talk", async () => {
    const { service, connect, removed } = setup({ ana: "editor" });
    await connect("ROOM01", "ana", "session-a");
    await service.recheck({ roomId: "ROOM01", userId: "ana" });
    expect(removed).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("doesn't put the sign-in's own id where others in the call can see it", async () => {
    const { connect, service } = setup();
    const { someone } = await connect("ROOM01", "ana", "session-a");
    expect(JSON.stringify(someone)).not.toContain("session-a");
    expect(someone.attributes?.signIn).toMatch(/^[0-9a-f]{24}$/);
    service.onModuleDestroy();
  });
});
