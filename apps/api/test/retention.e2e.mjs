/** How long an organisation's chat and audit log are kept, on the real database: what goes and what stays, once a day, never within a day of the policies being saved. A throwaway organisation with rooms; the job is run by hand on it alone. */
import "reflect-metadata";

import { randomUUID } from "node:crypto";

import { DEFAULT_ORG_POLICY } from "@codechatter/contracts";
import { createDb, schema } from "@codechatter/db";
import { eq, inArray } from "drizzle-orm";
import { Redis } from "ioredis";

import { RetentionService } from "../dist/orgs/retention.service.js";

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
const orgs = [`e2e-kept-${stamp}`, `e2e-other-${stamp}`];
const rooms = ["K", "O"].map((letter) => `${letter}${randomUUID().replace(/[^a-f2-9]/g, "").toUpperCase().slice(0, 5).padEnd(5, "A")}`);
const written = [];
// What the API writes with each clean-up, without the rest of the API behind it.
const audit = { record: async (entry) => void written.push(entry) };
const service = new RetentionService(database, redis, audit);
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
} catch (error) {
  check("ran to the end", false, error.stack);
} finally {
  await anotherDay().catch(() => {});
  await db.delete(schema.organization).where(inArray(schema.organization.id, orgs)).catch((error) => console.error(String(error)));
  check("the test's organisations are gone", (await db.select({ id: schema.rooms.id }).from(schema.rooms).where(inArray(schema.rooms.id, rooms))).length === 0);
  await database.close?.();
  redis.disconnect();
}
console.log(`\n${results.filter(Boolean).length}/${results.length} passed`);
process.exit(results.every(Boolean) ? 0 : 1);
