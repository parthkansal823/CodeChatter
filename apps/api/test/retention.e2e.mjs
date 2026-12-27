/** How long an organisation's chat and audit log are kept, on the real database: what goes and what stays, once a day, never within a day of the policies being saved. A throwaway organisation with rooms; the job is run by hand on it alone. */
import "reflect-metadata";

import { randomUUID } from "node:crypto";

import { DEFAULT_ORG_POLICY } from "@codechatter/contracts";
import { createDb, schema } from "@codechatter/db";
import { eq, inArray } from "drizzle-orm";
import { Redis } from "ioredis";

import { RetentionService } from "../dist/orgs/retention.service.js";
import { UnusedRoomsService } from "../dist/orgs/unused-rooms.service.js";
import { RoomsRepository } from "../dist/rooms/rooms.repository.js";

const results = [];
const check = (name, ok, detail = "") => {
  results.push(Boolean(ok));
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  — ${detail}` : ""}`);
};
const database = createDb(process.env.DATABASE_URL, { max: 3 });
const { db } = database;
const redis = new Redis(process.env.VALKEY_URL, { maxRetriesPerRequest: 2 });
const DAY = 86_400_000;
const stamp = Date.now().toString(36);
const now = new Date();
const ago = (days) => new Date(now.getTime() - days * DAY);
const orgs = [`e2e-kept-${stamp}`, `e2e-other-${stamp}`, `e2e-unused-${stamp}`];
const code = (letter) => `${letter}${randomUUID().replace(/[^a-f2-9]/g, "").toUpperCase().slice(0, 5).padEnd(5, "A")}`;
const rooms = ["K", "O"].map((letter) => `${letter}${randomUUID().replace(/[^a-f2-9]/g, "").toUpperCase().slice(0, 5).padEnd(5, "A")}`);
const written = [];
const documents = [];
// What the API writes with each clean-up, without the rest of the API behind it.
const audit = { record: async (entry) => void written.push(entry) };
// Deleting unused rooms has the real database and room rows; the rest of the API is noted down instead.
const told = [];
const cleared = [];
let mailDown = false;
const repository = new RoomsRepository(database);
const unused = new UnusedRoomsService(
  database,
  repository,
  { accessChanged: async (room) => void cleared.push(`access ${room}`) },
  { notify: async (notice) => (mailDown ? Promise.reject(new Error("down")) : void told.push(notice)) },
  { destroyRoom: async (room) => void cleared.push(`sandbox ${room}`) },
  audit,
  { deleteRoom: async (room) => void cleared.push(`files ${room}`) },
);
const service = new RetentionService(database, redis, audit, unused);
const texts = async (room) => (await db.select({ body: schema.messages.body }).from(schema.messages).where(eq(schema.messages.roomId, room))).map((row) => row.body).sort();
const actions = async (org) => (await db.select({ action: schema.auditEvents.action }).from(schema.auditEvents).where(eq(schema.auditEvents.orgId, org))).map((row) => row.action).sort();
const policy = (orgId, change, savedAt) => {
  const values = { policy: { ...DEFAULT_ORG_POLICY, ...change }, updatedAt: savedAt };
  return db.insert(schema.orgPolicies).values({ orgId, ...values }).onConflictDoUpdate({ target: schema.orgPolicies.orgId, set: values });
};
const anotherDay = () => redis.del(...orgs.map((org) => `retention:${org}:${now.toISOString().slice(0, 10)}`));

try {
  const [owner] = await db.select({ id: schema.user.id }).from(schema.user).where(eq(schema.user.email, "test1@codechatter.local"));
  await db.insert(schema.organization).values(orgs.map((id) => ({ id, name: id, slug: id, createdAt: now })));
  await db.insert(schema.rooms).values(rooms.map((id, index) => ({ id, orgId: orgs[index], name: `Kept ${stamp}`, createdBy: owner.id })));
  for (const [index, room] of rooms.entries()) {
    await db.insert(schema.messages).values([[100, "old"], [31, "a month"], [29, "recent"], [0, "today"]].map(([days, body]) => ({ roomId: room, body, createdAt: ago(days) })));
    await db.insert(schema.auditEvents).values([[400, "old"], [40, "newer"]].map(([days, action]) => ({ orgId: orgs[index], action, createdAt: ago(days) })));
  }

  await policy(orgs[0], { chatDays: 30, auditDays: 365 }, ago(0.5));
  check("nothing goes in the first day after it's saved", (await service.run(now, orgs[0])).size === 0 && (await texts(rooms[0])).length === 4);

  await policy(orgs[0], { chatDays: 30, auditDays: 365 }, ago(1.1));
  const first = (await service.run(now, orgs[0])).get(orgs[0]);
  check("then what's older goes, and the rest stays", first?.messages === 2 && first.events === 1 && (await texts(rooms[0])).join() === "recent,today" && (await actions(orgs[0])).join() === "newer", JSON.stringify(first));
  check("which the audit log says, with how much", written.length === 1 && written[0].action === "org.retention" && written[0].orgId === orgs[0] && written[0].data.messages === 2 && written[0].data.chatDays === 30, JSON.stringify(written[0]?.data));
  check("another organisation's is left alone", (await texts(rooms[1])).length === 4 && (await actions(orgs[1])).length === 2);

  await db.insert(schema.messages).values({ roomId: rooms[0], body: "old again", createdAt: ago(90) });
  check("once a day, whichever server asks", (await service.run(now, orgs[0])).size === 0 && (await texts(rooms[0])).length === 3);
  await anotherDay();
  await policy(orgs[0], { chatDays: null, auditDays: 30 }, ago(2));
  const second = (await service.run(now, orgs[0])).get(orgs[0]);
  check("chat that's kept stays, whatever its age", second?.messages === 0 && second.events === 1 && (await texts(rooms[0])).includes("old again"), JSON.stringify(second));

  await anotherDay();
  await policy(orgs[1], {}, ago(3));
  check("an organisation that hasn't said keeps everything", (await service.run(now, orgs[1])).size === 0 && (await texts(rooms[1])).length === 4);

  // More than one statement's worth.
  await db.insert(schema.messages).values(Array.from({ length: 5_200 }, () => ({ roomId: rooms[1], body: "many", createdAt: ago(60) })));
  await policy(orgs[1], { chatDays: 45 }, ago(3));
  const many = (await service.run(now, orgs[1])).get(orgs[1]);
  check("however many there are", many?.messages === 5_201 && (await texts(rooms[1])).join() === "a month,recent,today", JSON.stringify(many));

  // Unused rooms, after 90 days.
  const org = orgs[2];
  const old = { orgId: org, createdBy: owner.id, lastOpenedAt: ago(200), lastActiveAt: ago(200) };
  const [idle, chatty, edited, interview, automated, waiting, opened, alone, piped] = "ACEIWTRNP".split("").map(code);
  await db.insert(schema.rooms).values([
    { ...old, id: idle, name: "Idle" },
    { ...old, id: chatty, name: "Chatty", lastActiveAt: ago(5) },
    { ...old, id: edited, name: "Edited" },
    { ...old, id: interview, name: "Interview", kind: "interview" },
    { ...old, id: automated, name: "Automated", settings: { automationTriggers: { flow: { kind: "schedule" } } } },
    { ...old, id: waiting, name: "Waiting", settings: { automationWaits: { run: {} } } },
    { ...old, id: opened, name: "Opened" },
    { ...old, id: piped, name: "Piped", settings: { pipelineStarts: { "pipelines/nightly.yaml": { enabled: true } } } },
    { ...old, id: alone, name: "Nobody's", settings: { automationTriggers: {} } },
  ]);
  await db.insert(schema.roomMembers).values([idle, opened].map((roomId) => ({ roomId, userId: owner.id, role: "owner" })));
  await db.insert(schema.member).values({ id: `m-${stamp}`, organizationId: org, userId: owner.id, role: "owner", createdAt: now });
  documents.push(`room:${edited}:files`, `room:${idle}:files`);
  await db.insert(schema.docUpdates).values([
    { docName: `room:${edited}:files`, ts: ago(10), origin: "e2e", update: Buffer.from([0, 0]) },
    { docName: `room:${idle}:files`, ts: ago(200), origin: "e2e", update: Buffer.from([0, 0]) },
  ]);
  const left = async () => (await db.select({ name: schema.rooms.name }).from(schema.rooms).where(eq(schema.rooms.orgId, org))).map((row) => row.name).sort().join();
  const all = await left();
  const day = async (days, savedAt = ago(3)) => {
    const at = new Date(now.getTime() + days * DAY);
    await redis.del(`retention:${org}:${at.toISOString().slice(0, 10)}`);
    await policy(org, { unusedRoomDays: 90 }, savedAt);
    return (await service.run(at, org)).get(org);
  };
  written.length = 0;
  mailDown = true;
  await day(0);
  mailDown = false;
  check("nothing counts as told when telling fails", told.length === 0 && (await db.select({ at: schema.rooms.deleteWarnedAt }).from(schema.rooms).where(eq(schema.rooms.id, idle)))[0].at === null);
  const start = await day(0);
  check("nothing is deleted the first time, however old it is", start?.rooms === 0 && (await left()) === all, await left());
  check("owners are told, only of rooms nobody uses", told.map((notice) => notice.roomId).sort().join() === [idle, opened, alone].sort().join() && told.every((notice) => notice.type === "room.unused" && notice.userIds.join() === owner.id), JSON.stringify(told));
  check("with the day it may go", told[0]?.payload.date === new Date(now.getTime() + 14 * DAY).toISOString().slice(0, 10));
  await day(7);
  check("once, not every day", told.length === 3);
  check("and a day short of two weeks, all are there", (await day(13))?.rooms === 0 && (await left()) === all);
  await repository.markOpened([opened]);
  const gone = await day(14.1);
  check("then the unused ones go, and not one that's been opened, used in any way, an interview, or with automations or pipelines that start by themselves", gone?.rooms === 2 && (await left()) === "Automated,Chatty,Edited,Interview,Opened,Piped,Waiting", await left());
  check("with their files, history and sandbox", cleared.includes(`sandbox ${idle}`) && cleared.includes(`access ${idle}`) && cleared.includes(`files ${idle}`) && (await db.$count(schema.docUpdates, eq(schema.docUpdates.docName, `room:${idle}:files`))) === 0, cleared.join(" "));
  check("each in the audit log by name", written.map((entry) => `${entry.action} ${entry.data.name}`).sort().join() === "room.delete Idle,room.delete Nobody's", JSON.stringify(written));

  await db.update(schema.rooms).set({ lastOpenedAt: ago(200), deleteWarnedAt: ago(150) }).where(eq(schema.rooms.id, opened));
  told.length = 0;
  check("a warning from before the rule was last changed doesn't count: they're told again", (await day(0))?.rooms === 0 && told.some((notice) => notice.roomId === opened) && (await left()).includes("Opened"));
  // Opened between being chosen and being deleted.
  const { deleteRoom } = RoomsRepository.prototype;
  repository.deleteRoom = async (...args) => (await repository.markOpened([args[0]]), deleteRoom.apply(repository, args));
  check("a room opened the moment before it's deleted stays", (await day(14.1))?.rooms === 0 && (await left()).includes("Opened"), await left());
} catch (error) {
  check("ran to the end", false, error.stack);
} finally {
  await anotherDay().catch(() => {});
  for (const key of await redis.keys(`retention:${orgs[2]}:*`)) await redis.del(key);
  if (documents.length) await db.delete(schema.docUpdates).where(inArray(schema.docUpdates.docName, documents)).catch(() => {});
  await db.delete(schema.organization).where(inArray(schema.organization.id, orgs)).catch((error) => console.error(String(error)));
  check("the test's organisations are gone", (await db.select({ id: schema.rooms.id }).from(schema.rooms).where(inArray(schema.rooms.id, rooms))).length === 0);
  await database.close?.();
  redis.disconnect();
}
console.log(`\n${results.filter(Boolean).length}/${results.length} passed`);
process.exit(results.every(Boolean) ? 0 : 1);
