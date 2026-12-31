import { schema } from "@codechatter/db";
import { eq, is, sql } from "drizzle-orm";
import { PgTable } from "drizzle-orm/pg-core";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { AgentsService } from "../agents/agents.service.js";
import { RateLimiter } from "../ai/rate-limit.js";
import type { AuditService } from "../audit/audit.service.js";
import { textWithNul } from "../common/problem.filter.js";
import { MessagesService } from "../messages/messages.service.js";
import { RetentionService } from "../orgs/retention.service.js";
import type { UnusedRoomsService } from "../orgs/unused-rooms.service.js";
import { RoomsRepository } from "../rooms/rooms.repository.js";
import type { RoomsService } from "../rooms/rooms.service.js";
import { person, room, startServices, type Services } from "./services.js";

let services: Services;
beforeAll(async () => void (services = await startServices()));
afterAll(() => services?.stop());

const times = <T>(count: number, make: (index: number) => Promise<T>) => Promise.all(Array.from({ length: count }, (_, index) => make(index)));

describe("the migrations", () => {
  it("make every table and column the code reads", async () => {
    const tables = Object.values(schema).filter((each) => is(each, PgTable));
    expect(tables.length).toBeGreaterThan(20);
    for (const table of tables) await services.handle.db.select().from(table as PgTable).limit(1);
  });
});

describe("a room's edits", () => {
  it("are found by how their documents' names start, without reading every room's", async () => {
    const plan = await services.handle.db.transaction(async (tx) => {
      await tx.execute(sql`set local enable_seqscan = off`);
      return tx.execute(sql`explain select count(*) from doc_updates where doc_name like 'room:ABC234:%' and ts > now() - interval '7 days'`);
    });
    // Only an index made for it can look a name up by its start, unless the database sorts by bytes.
    expect(JSON.stringify([...plan])).toContain("~>=~");
  });
});

describe("what a room keeps by name (its flows, variables, connections)", () => {
  const entries = async (id: string, key: string) => Object.keys(((await services.handle.db.query.rooms.findFirst({ where: eq(schema.rooms.id, id) }))!.settings[key] ?? {}) as object);

  it("keeps everyone's when many change it at the same moment", async () => {
    const { roomId } = await person(services.handle);
    const rooms = new RoomsRepository(services.handle);
    await times(25, (n) => rooms.setSettingEntry(roomId, "variables", `v${n}`, { value: n }));
    expect(await entries(roomId, "variables")).toHaveLength(25);
    await times(25, (n) => (n % 2 ? rooms.setSettingEntry(roomId, "variables", `v${n}`, null) : rooms.setSettingEntry(roomId, "variables", `w${n}`, { value: n })));
    expect(await entries(roomId, "variables")).toHaveLength(26);
  });

  it("lets only one of two that are the same in", async () => {
    const { roomId } = await person(services.handle);
    const rooms = new RoomsRepository(services.handle);
    const added = await times(20, (n) => rooms.addSettingEntry(roomId, "flows", `t${n}`, { flowId: "one", kind: "webhook", n }, { most: 50, unlike: { flowId: "one", kind: "webhook" } }));
    expect(added.filter(Boolean)).toHaveLength(1);
    expect(await entries(roomId, "flows")).toHaveLength(1);
    // Another kind of start for the same flow isn't the same.
    expect(await rooms.addSettingEntry(roomId, "flows", "other", { flowId: "one", kind: "schedule" }, { most: 50, unlike: { flowId: "one", kind: "schedule" } })).toBe(true);
  });

  it("changes some fields of one, only while it's there and says what it did", async () => {
    const { roomId } = await person(services.handle);
    const rooms = new RoomsRepository(services.handle);
    const kept = async () => (await services.handle.db.query.rooms.findFirst({ where: eq(schema.rooms.id, roomId) }))!.settings.flows;
    await rooms.setSettingEntry(roomId, "flows", "one", { on: true, at: { hour: 2 }, seen: 1 });
    await times(20, (n) => rooms.patchSettingEntry(roomId, "flows", "one", { [`f${n}`]: n }));
    expect(await kept()).toMatchObject({ one: { on: true, seen: 1, f0: 0, f19: 19 } });
    expect(await rooms.patchSettingEntry(roomId, "flows", "one", { seen: 2 }, { on: true, at: { hour: 2 }, not: undefined })).toBe(true);
    expect(await rooms.patchSettingEntry(roomId, "flows", "one", { seen: 3 }, { at: { hour: 5 } })).toBe(false);
    expect(await rooms.patchSettingEntry(roomId, "flows", "two", { seen: 3 })).toBe(false);
    expect(await rooms.patchSettingEntry(roomId, "others", "one", { seen: 3 })).toBe(false);
    await rooms.setSettingEntry(roomId, "runs", "one", { ok: true }, { about: "flows" });
    await rooms.setSettingEntry(roomId, "runs", "two", { ok: true }, { about: "flows" });
    expect(await entries(roomId, "runs")).toEqual(["one"]);
    expect(await kept()).toMatchObject({ one: { seen: 2 } });
    expect(await entries(roomId, "flows")).toEqual(["one"]);
  });

  it("stops at the most there may be, and still lets one that's there be changed", async () => {
    const { roomId } = await person(services.handle);
    const rooms = new RoomsRepository(services.handle);
    const added = await times(20, (n) => rooms.addSettingEntry(roomId, "variables", `v${n}`, { value: n }, { most: 5 }));
    expect(added.filter(Boolean)).toHaveLength(5);
    const [there] = await entries(roomId, "variables");
    expect(await rooms.addSettingEntry(roomId, "variables", there!, { value: "new" }, { most: 5 })).toBe(true);
    expect(await entries(roomId, "variables")).toHaveLength(5);
  });
});

describe("a person's agents", () => {
  it("are never more than they may have, however many are made at once", async () => {
    const { user } = await person(services.handle);
    const agents = new AgentsService(services.handle, {} as RoomsService);
    const made = await Promise.allSettled(Array.from({ length: 30 }, (_, n) => agents.create(user as never, { name: `agent ${n}`, access: "read", rooms: null, days: 7 })));
    expect(made.filter((each) => each.status === "fulfilled")).toHaveLength(20);
    expect(await agents.list(user.id)).toHaveLength(20);
  });
});

describe("the chat", () => {
  it("is searched for what was typed, not for a pattern, past the first few hundred messages, and only in its room", async () => {
    const { user, orgId, roomId } = await person(services.handle);
    const other = await room(services.handle, orgId, user.id);
    const messages = new MessagesService(services.handle);
    const say = (body: string, where = roomId) => messages.create({ roomId: where, userId: user.id, body, clientId: randomUUID() });
    const first = await say("it's 100% done");
    await say("it's 100 done_here");
    for (let n = 0; n < 6; n += 1) await times(100, (each) => say(`line ${n}-${each}`));
    await say("100% in another room", other);
    expect((await messages.search(roomId, { q: "100%" } as never)).messages.map((each) => each.id)).toEqual([first.id]);
    expect((await messages.search(roomId, { q: "done_" } as never)).messages).toHaveLength(1);
    expect((await messages.search(roomId, { q: "%" } as never)).messages).toHaveLength(1);
  });

  it("comes in pages with nothing twice and nothing left out", async () => {
    const { user, roomId } = await person(services.handle);
    const messages = new MessagesService(services.handle);
    await times(45, (n) => messages.create({ roomId, userId: user.id, body: `m${n}`, clientId: randomUUID() }));
    const seen: string[] = [];
    for (let page = await messages.list(roomId, { limit: 20 }); page.length; page = await messages.list(roomId, { limit: 20, before: page.at(-1)!.id })) seen.push(...page.map((each) => each.body));
    expect(seen).toHaveLength(45);
    expect(new Set(seen).size).toBe(45);
  });

  it("has a message once when its sending is tried again, even at the same moment", async () => {
    const { user, roomId } = await person(services.handle);
    const messages = new MessagesService(services.handle);
    const clientId = randomUUID();
    const sent = await times(10, () => messages.create({ roomId, userId: user.id, body: "once", clientId }));
    expect(new Set(sent.map((each) => each.id)).size).toBe(1);
    expect(await messages.list(roomId, { limit: 20 })).toHaveLength(1);
  });
});

describe("how long things are kept", () => {
  it("removes what's older than the organisation says, nobody else's, and once a day for all the servers", async () => {
    const ours = await person(services.handle);
    const theirs = await person(services.handle);
    const { db, vault } = services.handle;
    const day = 86_400_000;
    const now = new Date();
    for (const { user, roomId } of [ours, theirs])
      for (const age of [1, 29, 31, 400]) await db.insert(schema.messages).values({ roomId, userId: user.id, body: vault.sealText("chat", roomId, `${age} days`), clientId: randomUUID(), createdAt: new Date(now.getTime() - age * day) });
    await db.insert(schema.orgPolicies).values({ orgId: ours.orgId, policy: { chatDays: 30 }, updatedAt: new Date(now.getTime() - 3 * day) });
    const audit = { record: async () => {} } as unknown as AuditService;
    const unused = { clean: async () => ({ deleted: 0 }) } as unknown as UnusedRoomsService;
    const servers = Array.from({ length: 4 }, () => new RetentionService(services.handle, services.redis, audit, unused));
    const runs = await Promise.all(servers.map((server) => server.run(now)));
    expect(runs.map((run) => run.get(ours.orgId)?.messages).filter((count) => count !== undefined)).toEqual([2]);
    const left = async (roomId: string) => (await db.select({ id: schema.messages.id }).from(schema.messages).where(eq(schema.messages.roomId, roomId))).length;
    expect(await left(ours.roomId)).toBe(2);
    expect(await left(theirs.roomId)).toBe(4);
  });
});

describe("text with a NUL in it", () => {
  it("is refused by PostgreSQL the way the API expects", async () => {
    const { roomId } = await person(services.handle);
    const { db } = services.handle;
    const why = (work: Promise<unknown>) => work.then(() => null, textWithNul);
    expect((await why(db.update(schema.rooms).set({ name: "a\0b" }).where(eq(schema.rooms.id, roomId))))?.status).toBe(400);
    expect((await why(db.update(schema.rooms).set({ settings: { a: "a\0b" } }).where(eq(schema.rooms.id, roomId))))?.status).toBe(400);
    // Another mistake isn't taken for it.
    expect(await why(db.execute(sql`select 1 / 0`))).toBeNull();
  });
});

describe("the limit on how often", () => {
  it("lets in exactly as many as it says when they all come at once", async () => {
    const limiter = new RateLimiter(services.redis, { limit: 25, windowSeconds: 60, prefix: "test" });
    const now = Date.now();
    const answers = await times(200, () => limiter.hit("someone", now));
    expect(answers.filter((each) => each.allowed)).toHaveLength(25);
    // A refused request isn't counted, so waiting is enough.
    expect((await limiter.hit("someone", now + 120_000)).allowed).toBe(true);
    expect((await limiter.hit("someone else", now)).allowed).toBe(true);
  });
});
