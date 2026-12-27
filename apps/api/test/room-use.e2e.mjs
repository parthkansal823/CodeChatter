/** What says a room is in use, on the running app: opening it, and an agent working in it. Rooms go unused, and are deleted, by it (retention.e2e.mjs), so if this stopped
 *  being written, rooms people use every day would go. Then the count the Policies page gives. A throwaway room.   node --env-file=../../.env test/room-use.e2e.mjs */
import { createRequire } from "node:module";

import { createDb, schema } from "@codechatter/db";
import { eq } from "drizzle-orm";

const { io } = createRequire(new URL("../../web/package.json", import.meta.url))("socket.io-client");
const BASE = process.env.APP_URL ?? "http://localhost:8080";
const results = [];
const check = (name, ok, detail = "") => {
  results.push(Boolean(ok));
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || !detail ? "" : `  — ${detail}`}`);
};
const database = createDb(process.env.DATABASE_URL, { max: 2 });
const { db } = database;
const LONG_AGO = new Date(Date.now() - 200 * 86_400_000);
let cookie = "";
const call = async (method, path, json, headers = {}) => {
  const response = await fetch(`${BASE}/api${path}`, { method, headers: { origin: BASE, cookie, ...(json && { "content-type": "application/json" }), ...headers }, body: json && JSON.stringify(json) });
  return { status: response.status, response, body: await response.json().catch(() => null) };
};
let room;
let token;
let socket;
const age = () => db.update(schema.rooms).set({ lastOpenedAt: LONG_AGO, lastActiveAt: LONG_AGO, updatedAt: schema.rooms.updatedAt }).where(eq(schema.rooms.id, room.id));
const usedNow = async () => {
  for (let i = 0; i < 20; i++) {
    const [row] = await db.select({ at: schema.rooms.lastOpenedAt }).from(schema.rooms).where(eq(schema.rooms.id, room.id));
    if (Date.now() - row.at.getTime() < 60_000) return true;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return false;
};
try {
  const signedIn = await call("POST", "/auth/sign-in/email", { email: "test1@codechatter.local", password: "codechatter123" });
  cookie = signedIn.response.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");
  room = (await call("POST", "/rooms", { name: "Room in use", description: "", templateId: "python", visibility: "private", joinPolicy: "invite" })).body;
  const [{ orgId, updatedAt }] = await db.select({ orgId: schema.rooms.orgId, updatedAt: schema.rooms.updatedAt }).from(schema.rooms).where(eq(schema.rooms.id, room.id));
  const unused = async () => (await call("GET", `/orgs/${orgId}/policy`)).body.effect.unusedRooms;

  const before = await unused();
  await age();
  const after = await unused();
  check("the Policies page counts it once nobody has used it for that long", after["90"] === before["90"] + 1 && after["180"] === before["180"] + 1 && after["365"] === before["365"], JSON.stringify({ before, after }));
  await call("GET", "/rooms");
  check("being in someone's list isn't use", (await unused())["90"] === after["90"]);

  socket = io(BASE, { path: "/socket.io", transports: ["websocket"], extraHeaders: { cookie, origin: BASE } });
  const joined = await socket.timeout(10_000).emitWithAck("room:join", room.id);
  check("opening it is", joined.ok && (await usedNow()), JSON.stringify(joined));
  check("and isn't written as a change to the room", (await db.select({ at: schema.rooms.updatedAt }).from(schema.rooms).where(eq(schema.rooms.id, room.id)))[0].at.getTime() === updatedAt.getTime());

  await age();
  token = (await call("POST", "/me/agents", { name: `use ${Date.now()}`, days: 7, access: "read", rooms: [room.id] })).body;
  const read = await call("GET", `/v1/rooms/${room.id}/files`, undefined, { cookie: "", authorization: `Bearer ${token.token}` });
  check("so is an agent looking at its files", read.status === 200 && (await usedNow()), `${read.status} ${JSON.stringify(read.body).slice(0, 200)}`);
} catch (error) {
  check("ran to the end", false, error.stack);
} finally {
  socket?.disconnect();
  if (token) await call("DELETE", `/me/agents/${token.agent?.id ?? token.id}`);
  if (room) check("the test's room is gone", (await call("DELETE", `/rooms/${room.id}`)).status === 204);
  await database.close?.();
}
console.log(`\n${results.filter(Boolean).length}/${results.length} passed`);
process.exit(results.every(Boolean) ? 0 : 1);
