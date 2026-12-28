/** Every action the API writes to the audit log has a name in plain words on its page. */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { SECURITY_ACTIONS } from "@codechatter/contracts";

import { actionLabel } from "./audit-actions";

const API = fileURLToPath(new URL("../../../api/src", import.meta.url));

/** The actions named in a file that records any: whole names, and those ending in one of a few words (`database.${change}`). */
function recorded(source: string): { names: string[]; families: string[] } {
  if (!/\baudit\s*\.record\(|\.audit\.record\(/.test(source)) return { names: [], families: [] };
  // What it passes to `record` itself, or to the file's own helper around it (`this.note(…, "room.member.role", …)`).
  const names = [...source.matchAll(/(?:action: |\.note\([^)]*?)"([a-z]+(?:\.[a-z-]+)*)"/g)].map((m) => m[1]!);
  const families = [...source.matchAll(/action: `([a-z]+)\.\$\{/g)].map((m) => m[1]!);
  return { names, families };
}

test("every audited action has a name", () => {
  const files = readdirSync(API, { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"));
  const all = files.map((file) => recorded(readFileSync(join(API, file), "utf8")));
  const names = new Set(all.flatMap((found) => found.names));
  assert.ok(names.size >= 25, `only ${names.size} found: has how they're recorded changed?`);
  assert.deepEqual([...names].filter((name) => actionLabel(name) === name), []);
  // The two families, with what each can end in.
  assert.deepEqual([...new Set(all.flatMap((found) => found.families))].sort(), ["database", "kube"]);
  for (const name of ["start", "stop", "reset", "delete"].map((change) => `database.${change}`)) assert.notEqual(actionLabel(name), name);
  for (const name of ["up", "down", "apply", "delete"].map((op) => `kube.${op}`)) assert.notEqual(actionLabel(name), name);
});

test("every security event has a name too, and is on the page about them", () => {
  const page = readFileSync(fileURLToPath(new URL("../../../../docs/security-events.md", import.meta.url)), "utf8");
  assert.deepEqual(SECURITY_ACTIONS.filter((name) => actionLabel(name) === name), []);
  assert.deepEqual(SECURITY_ACTIONS.filter((name) => !page.includes(`\`${name}\``)), []);
});

test("one we don't know shows as it is", () => {
  assert.equal(actionLabel("something.new"), "something.new");
  assert.equal(actionLabel("constructor"), "constructor");
});
