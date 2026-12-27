import { schema, Vault, type SealedBytes, type SealedJson, type SealedText } from "@codechatter/db";
import { getTableColumns, is } from "drizzle-orm";
import { getTableConfig, PgTable } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";

import { openPayload, sealPayload } from "../notifications/notifications.service.js";
import { queriesFor, resealed, SEALED_PLACES, type SealedPlace } from "./reseal.js";
import { SecretBox } from "./secret-box.js";
import { sealToken } from "./token-box.js";

const AUTH = "s".repeat(40);
const older = new Vault("b".repeat(40));
const both = new Vault(`${"a".repeat(40)},${"b".repeat(40)}`);
const box = new SecretBox(both, AUTH);
const placeOf = (table: string, column: string) => SEALED_PLACES.find((place) => place.table === table && place.column === column)!;

describe("sealing again under the newest key", () => {
  it("covers every sealed column there is", () => {
    const sealed = Object.values(schema)
      .flatMap((one) => (is(one, PgTable) ? [one as PgTable] : []))
      .flatMap((table) =>
        Object.values(getTableColumns(table))
          .filter((column) => column.columnType === "PgCustomColumn" && ["bytea", "text", "jsonb"].includes(column.getSQLType()))
          .map((column) => `${getTableConfig(table).name}.${column.name.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)}`),
      );
    expect(sealed.length).toBeGreaterThan(24);
    const covered = SEALED_PLACES.map((place) => `${place.table}.${place.column}`);
    expect(sealed.filter((name) => !covered.includes(name))).toEqual([]);
  });

  it("takes bytes and text from before there was a key, and from an older one", () => {
    const place = placeOf("doc_updates", "update");
    const owner = "room:ABC123:files";
    for (const value of [Buffer.from("plain"), older.sealBytes("doc", owner, Buffer.from("plain"))]) {
      const { next, unreadable } = resealed(place, { owner, value }, both, box);
      expect(unreadable).toBe(0);
      expect(Buffer.from(new Vault("a".repeat(40)).openBytes("doc", owner, next as SealedBytes<"doc">)).toString()).toBe("plain");
    }
  });

  it("moves keys sealed under BETTER_AUTH_SECRET, and leaves one it can't open", () => {
    const place = placeOf("org_ai", "key_sealed");
    const { next } = resealed(place, { owner: "org1", value: sealToken(AUTH, "sk-one", "org-ai-key v1") }, both, box);
    expect(String(next)).toMatch(/^cc1:/);
    expect(box.open("org-ai", "org1", String(next))).toBe("sk-one");
    // Another organisation's row doesn't open it.
    expect(box.open("org-ai", "org2", String(next))).toBeNull();
    expect(resealed(place, { owner: "org1", value: sealToken("x".repeat(40), "sk-one", "org-ai-key v1") }, both, box)).toEqual({ next: null, unreadable: 1 });
    // Not sealed at all: someone else wrote it there.
    expect(resealed(place, { owner: "org1", value: "sk-planted" }, both, box)).toEqual({ next: null, unreadable: 1 });
  });

  it("takes JSON as it was before there was a key, and from an older one", () => {
    const place = placeOf("interviews", "paper");
    const paper = [{ id: "q1", prompt: "Reverse a string" }];
    // The query reads either as text.
    for (const value of [JSON.stringify(paper), String(older.sealJson("interview", "ROOM01", paper))]) {
      const { next, unreadable } = resealed(place, { owner: "ROOM01", value }, both, box);
      expect(unreadable).toBe(0);
      expect(new Vault("a".repeat(40)).openJson("interview", "ROOM01", next as SealedJson<"interview", typeof paper>)).toEqual(paper);
    }
    expect(resealed(place, { owner: "ROOM02", value: String(older.sealJson("interview", "ROOM01", paper)) }, both, box)).toEqual({ next: null, unreadable: 1 });
  });

  it("goes into a room's settings, and changes nothing else there", () => {
    const place = placeOf("rooms", "settings");
    const settings = {
      sandboxImage: "full",
      automationConnections: { db: { piece: "postgres", sealed: sealToken(AUTH, "{}", "automation-connection v1"), shown: { host: "db" } } },
      automationVariables: { REGION: { value: "eu", by: "Asha", at: 1 }, VERSION: { value: "v1.2.3.4", by: null, at: null } },
      automationTriggers: { t1: { id: "t1", tokenSealed: sealToken(AUTH, "token"), auth: { kind: "header", header: "x-key", secretSealed: sealToken(AUTH, "shh") } }, t2: { id: "t2", kind: "schedule" } },
    };
    const { next, unreadable } = resealed(place, { owner: "ABC123", value: settings }, both, box) as { next: typeof settings; unreadable: number };
    expect(unreadable).toBe(0);
    expect(next.sandboxImage).toBe("full");
    expect(next.automationConnections.db.shown).toEqual({ host: "db" });
    expect(next.automationTriggers.t2).toEqual({ id: "t2", kind: "schedule" });
    expect(box.open("connection", "ABC123", next.automationConnections.db.sealed)).toBe("{}");
    expect(box.open("variable", "ABC123", next.automationVariables.REGION.value)).toBe("eu");
    expect(box.open("variable", "ABC123", next.automationVariables.VERSION.value)).toBe("v1.2.3.4");
    expect(box.open("trigger", "ABC123", next.automationTriggers.t1.tokenSealed)).toBe("token");
    expect(box.open("trigger", "ABC123", next.automationTriggers.t1.auth.secretSealed)).toBe("shh");
    expect(JSON.stringify(next)).not.toMatch(/"eu"|shh|v1\.2\.3/);
    // Done: nothing to write the second time.
    expect(resealed(place, { owner: "ABC123", value: next }, both, box)).toEqual({ next: null, unreadable: 0 });
  });

  it("seals the words a notification quotes, and nothing else in it", () => {
    const place = placeOf("notifications", "payload");
    for (const excerpt of ["@Ben the password is hunter2", older.sealText("notification", "u1", "@Ben the password is hunter2")]) {
      const { next } = resealed(place, { owner: "u1", value: { path: "app.py", line: 4, excerpt } }, both, box) as { next: { path: string; line: number; excerpt: SealedText<"notification"> } };
      expect(next).toMatchObject({ path: "app.py", line: 4 });
      expect(String(next.excerpt)).toMatch(/^cc1:/);
      expect(openPayload(both, "u1", next)).toEqual({ path: "app.py", line: 4, excerpt: "@Ben the password is hunter2" });
      // For someone else it still says what happened, without the words.
      expect(openPayload(both, "u2", next)).toEqual({ path: "app.py", line: 4 });
    }
    expect(sealPayload(both, "u1", { role: "editor" })).toEqual({ role: "editor" });
  });

  it("numbers its queries' values in order", () => {
    const place = placeOf("doc_updates", "update") as SealedPlace;
    const { next, write } = queriesFor(place);
    expect(next).toContain(`("doc_name", "seq") > ($2::text::text, $3::text::bigint)`);
    expect(write).toBe(`update "doc_updates" set "update" = $1::bytea where "doc_name" = $2::text::text and "seq" = $3::text::bigint and "update" = $4::bytea`);
  });
});

describe("kept keys without a DATA_KEY", () => {
  it("are sealed all the same", () => {
    const plain = new SecretBox(new Vault(""), AUTH);
    const sealed = String(plain.seal("github-token", "u1", "ghp"));
    expect(sealed).toMatch(/^v1\./);
    expect(plain.open("github-token", "u1", sealed)).toBe("ghp");
    // And open once there is one.
    expect(box.open("github-token", "u1", sealed)).toBe("ghp");
  });
});
