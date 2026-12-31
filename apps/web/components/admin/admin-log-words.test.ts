/** What a line of the server's log says about each kind of event, and that it never guesses who did something. */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { AdminLogItem } from "@codechatter/contracts";

import { whatElse, whoDid, whomAbout } from "./admin-log-words";

const ana = { id: "ana", name: "Ana", email: "ana@example.test" };
const admin = { id: "root", name: "", email: "root@example.test" };
const event = (over: Partial<AdminLogItem>): AdminLogItem => ({ id: "1", at: "2026-12-29T10:00:00.000Z", action: "instance.user.ban", actor: admin, about: ana, targetType: "user", targetId: "ana", data: null, ip: null, userAgent: null, ...over });

test("who did it", () => {
  assert.deepEqual(whoDid(event({})), { name: "root@example.test", more: null });
  assert.equal(whoDid(event({ action: "account.password", actor: ana })), null);
  assert.deepEqual(whoDid(event({ action: "instance.user.role", actor: null, data: { operator: "console:deploy" } })), { name: "The server's console", more: "console:deploy" });
  assert.equal(whoDid(event({ action: "account.locked", actor: null }))?.name, "Nobody knows");
  // An admin whose own account is gone since isn't taken for the person it happened to.
  assert.equal(whoDid(event({ actor: null }))?.name, "A deleted account");
});

test("whom it's about, also once their account is gone", () => {
  assert.deepEqual(whomAbout(event({})), { name: "Ana", more: "ana@example.test" });
  assert.deepEqual(whomAbout(event({ about: null })), { name: "A deleted account", more: "ana" });
  assert.deepEqual(whomAbout(event({ about: null, targetType: "agent", targetId: "a1", data: { name: "Nod" } })), { name: "Nod", more: "Agent" });
});

test("what else there is to say", () => {
  assert.equal(whatElse(event({ data: { source: "api", reason: "Spam", expiresAt: null } })), "Reason: Spam · Until it's lifted");
  assert.match(whatElse(event({ data: { reason: "Spam", expiresAt: "2026-12-30T10:00:00.000Z" } })), /^Reason: Spam · Until .*2026/);
  assert.equal(whatElse(event({ action: "instance.user.role", data: { role: "admin" } })), "Made an instance admin");
  assert.equal(whatElse(event({ action: "instance.user.role", data: { role: "user" } })), "No longer an instance admin");
  assert.equal(whatElse(event({ action: "instance.user.role", data: { role: "user", unchanged: true } })), "Wasn't one already");
  assert.equal(whatElse(event({ action: "account.password", data: { byLink: true } })), "With a link from their email");
  assert.equal(whatElse(event({ action: "agent.connect", data: { access: "run", rooms: ["AAAAAA"], expiresAt: null } })), "Edit and run · 1 room");
  assert.equal(whatElse(event({ action: "agent.connect", data: { access: "read", rooms: null } })), "Look only · All their rooms");
  assert.equal(whatElse(event({ action: "instance.log.export", targetType: null, targetId: null, about: null, data: {} })), "All of it");
  assert.match(whatElse(event({ action: "instance.log.export", data: { kind: "accounts", person: "ana@", address: "203.0.113.", from: "2026-12-01T00:00:00.000Z" } })), /^Only accounts · Person: ana@ · Address: 203\.0\.113\. · From .*2026/);
  // One this page doesn't know says what's in it.
  assert.equal(whatElse(event({ action: "account.new-thing", data: { how: "by post", list: [1] } })), "how: by post");
});
