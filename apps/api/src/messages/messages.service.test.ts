/** Verify unread query batching, cursor validation, literal scoped search, contextual history and deletion-driven live refreshes. */
import { Vault, type DbHandle } from "@codechatter/db";
import { ConflictException, NotFoundException } from "@nestjs/common";
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

import { MessagesService } from "./messages.service.js";

const dialect = new PgDialect({ casing: "snake_case" });
const id = (number: number) => `019baabc-0000-7000-8000-${String(number).padStart(12, "0")}`;
const state = { roomId: "E2ETST", count: 3, readThroughId: id(1), firstUnreadId: id(2) };
function row(number: number) {
  return {
    message: {
      id: id(number),
      roomId: "E2ETST",
      userId: "sender",
      kind: "text",
      body: `Message ${number}`,
      clientId: null,
      createdAt: new Date("2026-11-18T00:00:00Z"),
    },
    author: { id: "sender", name: "Sender", image: null },
  };
}
function setup() {
  const where = vi.fn<(predicate: SQL) => unknown>();
  const orderBy = vi.fn<(order: SQL) => unknown>();
  const limit = vi.fn<(count: number) => Promise<ReturnType<typeof row>[]>>().mockResolvedValue([]);
  const select = vi.fn(() => ({
    from: vi.fn(() => ({
      leftJoin: vi.fn(() => ({
        where: where.mockImplementation(() => ({ orderBy: orderBy.mockImplementation(() => ({ limit })) })),
      })),
    })),
  }));
  const execute = vi.fn().mockResolvedValue([]);
  const returning = vi.fn().mockResolvedValue([{ id: id(1) }]);
  const updateWhere = vi.fn((_predicate: SQL) => ({ returning }));
  const set = vi.fn((_fields: { deletedAt: SQL }) => ({ where: updateWhere }));
  const update = vi.fn(() => ({ set }));
  const onConflictDoNothing = vi.fn().mockResolvedValue(undefined);
  const values = vi.fn((_input: { roomId: string; userId: string }) => ({ onConflictDoNothing }));
  const insert = vi.fn(() => ({ values }));
  const service = new MessagesService({ db: { select, execute, update, insert }, vault: new Vault("") } as unknown as DbHandle);
  return {
    service,
    execute,
    select,
    where,
    orderBy,
    limit,
    updateWhere,
    set,
    returning,
    insert,
    values,
    onConflictDoNothing,
  };
}

describe("retried chat sends", () => {
  function sender() {
    const original = { ...row(1).message, clientId: id(99), deletedAt: null as Date | null };
    const returning = vi.fn().mockResolvedValue([]);
    const values = vi.fn(() => ({ onConflictDoNothing: vi.fn(() => ({ returning })) }));
    const update = vi.fn(() => ({ set: vi.fn(() => ({ where: vi.fn().mockResolvedValue(undefined) })) }));
    const author = vi.fn().mockResolvedValue(row(1).author);
    const execute = vi.fn().mockResolvedValue([{ userId: "reader" }]);
    const service = new MessagesService({
      db: {
        insert: vi.fn(() => ({ values })),
        update,
        execute,
        query: { messages: { findFirst: vi.fn().mockResolvedValue(original) }, user: { findFirst: author } },
      },
      vault: new Vault(""),
    } as unknown as DbHandle);
    return { service, returning, update, author, original, execute };
  }

  it("returns the same original send on a retry and invalidates unread only once", async () => {
    const f = sender();
    const push = vi.fn();
    f.service.setUnreadPush(push);
    f.returning.mockResolvedValueOnce([f.original]).mockResolvedValueOnce([]);
    const input = { roomId: "E2ETST", userId: "sender", clientId: id(99), body: "Message 1" };
    const first = await f.service.create(input),
      retry = await f.service.create(input);
    expect(retry).toEqual(first);
    expect(retry.author?.id).toBe("sender");
    expect(push).toHaveBeenCalledExactlyOnceWith("reader", { roomId: "E2ETST", reason: "message" });
  });

  it("rejects a reused client ID owned by another sender instead of assigning the current author", async () => {
    const f = sender();
    const push = vi.fn();
    f.service.setUnreadPush(push);
    await expect(
      f.service.create({ roomId: "E2ETST", userId: "impostor", clientId: id(99), body: "Different text" }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(f.update).not.toHaveBeenCalled();
    expect(f.author).not.toHaveBeenCalled();
    expect(f.execute).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
  });

  it("does not revive a deleted message when an old send is retried", async () => {
    const f = sender();
    f.original.deletedAt = new Date();
    await expect(
      f.service.create({ roomId: "E2ETST", userId: "sender", clientId: id(99), body: "Message 1" }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(f.update).not.toHaveBeenCalled();
    expect(f.author).not.toHaveBeenCalled();
    expect(f.execute).not.toHaveBeenCalled();
  });
});

describe("chat unread service", () => {
  it("fetches all dashboard room counts in exactly one database call", async () => {
    const f = setup();
    f.execute.mockResolvedValue([
      { ...state, count: 5000 },
      { ...state, roomId: "ROOM02", count: 0, firstUnreadId: null },
    ]);
    expect(await f.service.unread("reader")).toEqual({
      rooms: [
        { ...state, count: 100 },
        { ...state, roomId: "ROOM02", count: 0, firstUnreadId: null },
      ],
    });
    expect(f.execute).toHaveBeenCalledTimes(1);
  });

  it("registers a reader where counting starts for them, never moving a read position that's there", async () => {
    const f = setup();
    f.execute.mockResolvedValue([state]);
    expect(await f.service.unreadInRoom("E2ETST", "reader")).toEqual(state);
    const registered = dialect.sqlToQuery(f.execute.mock.calls[0]![0]).sql;
    expect(registered).toContain("insert into room_chat_reads");
    expect(registered).toContain("on conflict (room_id, user_id) do nothing");
  });

  it("pushes a successful atomic read to the same person's devices and returns authoritative state", async () => {
    const f = setup();
    const push = vi.fn();
    f.service.setUnreadPush(push);
    f.execute
      .mockResolvedValueOnce([{ readThroughId: id(5) }])
      .mockResolvedValueOnce([{ ...state, readThroughId: id(5), count: 0, firstUnreadId: null }]);
    expect(await f.service.markRead("E2ETST", "reader", id(2))).toMatchObject({
      readThroughId: id(5),
      count: 0,
    });
    expect(dialect.sqlToQuery(f.execute.mock.calls[0]![0]).sql).toContain("greatest(");
    expect(push).toHaveBeenCalledExactlyOnceWith("reader", { roomId: "E2ETST", reason: "read" });
  });

  it("does not advance or push a missing or other-room message", async () => {
    const f = setup();
    const push = vi.fn();
    f.service.setUnreadPush(push);
    await expect(f.service.markRead("E2ETST", "reader", id(1))).rejects.toBeInstanceOf(NotFoundException);
    expect(f.execute).toHaveBeenCalledTimes(1);
    expect(push).not.toHaveBeenCalled();
  });
});

describe("room-scoped chat search and history", () => {
  /** A chat of this many messages, newest first; the database only knows which room, and where to start. */
  function chat(bodies: string[]) {
    const f = setup();
    const vault = new Vault("k".repeat(40));
    const rows = bodies.map((body, index) => {
      const one = row(bodies.length - index);
      return { ...one, message: { ...one.message, body: vault.sealText("chat", "E2ETST", body) as unknown as string } };
    });
    f.limit.mockImplementation(async (count) => {
      const before = dialect.sqlToQuery(f.where.mock.calls.at(-1)![0]).params[1] as string | undefined;
      const from = before ? rows.findIndex((one) => one.message.id === before) + 1 : 0;
      return rows.slice(from, from + count);
    });
    (f.service as unknown as { handle: { vault: Vault } }).handle.vault = vault;
    return f;
  }

  it("finds every word of a search in sealed messages, 50 at a time, and exposes a More cursor", async () => {
    const f = chat([...Array.from({ length: 60 }, (_, index) => `${index} 100% of PATH_NAME in C:\\tmp`), "100 percent of path_name in c:\\tmp"]);
    const query = { q: "100% path_name C:\\tmp" };
    const first = await f.service.search("E2ETST", query);
    const predicate = dialect.sqlToQuery(f.where.mock.calls[0]![0]);
    expect(predicate.sql).toContain('"messages"."room_id" =');
    expect(predicate.sql).toContain('"messages"."deleted_at" is null');
    // What's searched for never goes to the database.
    expect(predicate.params).toEqual(["E2ETST"]);
    expect(first.messages.map((message) => Number(message.body.split(" ")[0]))).toEqual(Array.from({ length: 50 }, (_, index) => index));
    expect(first).toMatchObject({ hasMore: true, nextBefore: id(12) });
    const second = await f.service.search("E2ETST", { ...query, before: first.nextBefore! });
    expect(second.messages).toHaveLength(10);
    expect(second).toMatchObject({ hasMore: false, nextBefore: null });
  });

  it("does not invent another search page when only 50 results exist", async () => {
    const f = chat(Array.from({ length: 50 }, () => "50%"));
    expect(await f.service.search("E2ETST", { q: "%" })).toMatchObject({ hasMore: false, nextBefore: null });
  });

  it("stops after a long way back and says where to go on, though nothing was found", async () => {
    const f = chat([...Array.from({ length: 10_400 }, () => "small talk"), "the needle"]);
    const first = await f.service.search("E2ETST", { q: "needle" });
    expect(first).toEqual({ messages: [], hasMore: true, nextBefore: id(402) });
    expect((await f.service.search("E2ETST", { q: "needle", before: first.nextBefore! })).messages.map((message) => message.body)).toEqual(["the needle"]);
  });

  it("shows the rest of a chat when one message can't be opened", async () => {
    const f = chat(["hello", "there"]);
    f.limit.mockResolvedValue([row(2), { ...row(1), message: { ...row(1).message, body: new Vault("z".repeat(40)).sealText("chat", "E2ETST", "gone") as unknown as string } }]);
    expect((await f.service.list("E2ETST", { limit: 10 })).map((message) => message.body)).toEqual(["Message 2", "This message can't be read."]);
  });

  it("refuses a missing/deleted or other-room context before asking for surrounding messages", async () => {
    const f = setup();
    await expect(f.service.context("E2ETST", id(9))).rejects.toBeInstanceOf(NotFoundException);
    expect(f.limit).toHaveBeenCalledTimes(1);
    const predicate = dialect.sqlToQuery(f.where.mock.calls[0]![0]);
    expect(predicate.params).toEqual(["E2ETST", id(9)]);
    expect(predicate.sql).toContain('"messages"."deleted_at" is null');
  });

  it("returns 25 neighbours each side in chronological order with further-page flags", async () => {
    const f = setup();
    f.limit
      .mockResolvedValueOnce([row(50)])
      .mockResolvedValueOnce(Array.from({ length: 26 }, (_, index) => row(49 - index)))
      .mockResolvedValueOnce(Array.from({ length: 26 }, (_, index) => row(51 + index)));
    const result = await f.service.context("E2ETST", id(50));
    expect(result.messages.map((message) => message.id)).toEqual(
      Array.from({ length: 51 }, (_, index) => id(25 + index)),
    );
    expect(result).toMatchObject({ hasMoreBefore: true, hasMoreAfter: true });
  });

  it("selects the nearest newer page but preserves the existing newest-first response shape", async () => {
    const f = setup();
    f.limit.mockResolvedValue([row(2), row(3)]);
    expect((await f.service.list("E2ETST", { after: id(1), limit: 2 })).map((message) => message.id)).toEqual(
      [id(3), id(2)],
    );
    expect(dialect.sqlToQuery(f.orderBy.mock.calls[0]![0]).sql).toContain("asc");
  });
});

describe("chat deletion and personal refresh recipients", () => {
  it("soft-deletes only the caller's message and invalidates current permitted readers", async () => {
    const f = setup();
    const push = vi.fn();
    f.service.setUnreadPush(push);
    f.execute.mockResolvedValue([{ userId: "reader" }, { userId: "sender" }]);
    expect(await f.service.deleteOwn("E2ETST", "sender", id(1))).toEqual({ ok: true });
    const predicate = dialect.sqlToQuery(f.updateWhere.mock.calls[0]![0]);
    expect(predicate.params).toEqual(["E2ETST", id(1), "sender"]);
    expect(dialect.sqlToQuery(f.set.mock.calls[0]![0].deletedAt).sql).toContain("coalesce(");
    expect(push.mock.calls).toEqual([
      ["reader", { roomId: "E2ETST", reason: "deleted" }],
      ["sender", { roomId: "E2ETST", reason: "deleted" }],
    ]);
    const audience = dialect.sqlToQuery(f.execute.mock.calls[0]![0]).sql;
    expect(audience).toContain("membership.status = 'active'");
    expect(audience).toContain("room.visibility = 'public'");
  });

  it("returns the same not-found result for a missing message or someone else's message", async () => {
    const f = setup();
    f.returning.mockResolvedValue([]);
    await expect(f.service.deleteOwn("E2ETST", "other", id(1))).rejects.toBeInstanceOf(NotFoundException);
    expect(f.execute).not.toHaveBeenCalled();
  });
});
