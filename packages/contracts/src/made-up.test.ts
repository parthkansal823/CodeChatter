// Made-up inputs (fast-check) for what reads text somebody else wrote: file patterns, secrets, .env files, roles. Each says what must hold whatever comes.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import { RoomPath } from "./agent-access.js";
import { readEnv } from "./env-file.js";
import { matchesGlob } from "./globs.js";
import { shellWords } from "./http-studio/curl.js";
import { assignableMemberRoles, assignableRoles, can, ROOM_ACTIONS, ROOM_ROLES } from "./permissions.js";
import { knownSecrets, redactSecrets, secretPlaces, swapSecrets } from "./secrets.js";

/** What a glob means, as a regular expression: right for short ones, and it hangs on long ones. */
function asRegExp(glob: string): RegExp {
  const name = (text: string) => text.replace(/[.+^$()|[\]\\{}]/g, "\\$&").replace(/\*/g, "[^/]*").replace(/\?/g, "[^/]");
  const source = glob.split(/(\*\*\/|\*\*|\{[^{}]*\})/).map((part) => {
    if (part === "**/") return "(?:.*/)?";
    if (part === "**") return ".*";
    if (/^\{.*\}$/.test(part)) return `(?:${part.slice(1, -1).split(",").map(name).join("|")})`;
    return name(part);
  });
  return new RegExp(`^${source.join("")}$`, "s");
}

describe("file patterns", () => {
  const piece = fc.constantFrom("a", "b", ".", "*", "?", "**/", "**", "/", "{a,b}", "{a*,?b,}", "x/");
  // Three stars in a row, or a pattern that starts with a slash or a dot, are written another way.
  const pattern = fc.array(piece, { minLength: 1, maxLength: 6 }).map((all) => all.join("")).filter((glob) => !glob.includes("***") && !/^\.?\//.test(glob));
  const path = fc.string({ unit: fc.constantFrom("a", "b", "x", ".", "/"), maxLength: 9 });

  it("mean what they say", async () => {
    await fc.assert(fc.property(pattern, path, (glob, name) => matchesGlob(glob, name) === asRegExp(glob).test(name)), { numRuns: 4000 });
  });

  it("never hold the server, however many stars and however long the name", async () => {
    const started = process.threadCpuUsage().user;
    for (const glob of ["*a".repeat(90) + "*b", "**/".repeat(60) + "b", "{a*,*a}".repeat(28) + "b"]) expect(matchesGlob(glob, "a".repeat(255))).toBe(false);
    expect((process.threadCpuUsage().user - started) / 1000).toBeLessThan(1500);
  });
});

describe("secrets", () => {
  const key = fc.string({ unit: fc.constantFrom(..."ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789"), minLength: 36, maxLength: 36 });
  // What's around a key ends before it starts: a longer word with a key's letters in it isn't that key.
  const around = fc.string({ maxLength: 60 }).map((text) => `${text} `);

  it("a key is taken out wherever it is", async () => {
    await fc.assert(fc.property(around, key, around, (before, secret, after) => !redactSecrets(`${before}ghp_${secret} ${after}`).includes(secret)), { numRuns: 1500 });
  });

  it("a value from the room's .env is found in any text", async () => {
    await fc.assert(
      fc.property(around, key, around, (before, secret, after) => {
        const known = knownSecrets([{ path: ".env", text: `PAYMENT_TOKEN=${secret}\n` }]);
        const text = `${before}${secret} ${after}`;
        return !swapSecrets(text, secretPlaces(text, { known }), () => "").includes(secret);
      }),
      { numRuns: 1500 },
    );
  });

  it("the places are in order, inside the text, and never overlap", async () => {
    await fc.assert(
      fc.property(fc.array(fc.oneof(fc.string(), key.map((secret) => `api_key="${secret}"`), key.map((secret) => `sk_live_${secret}`)), { maxLength: 8 }), (parts) => {
        const text = parts.join("\n");
        let last = 0;
        for (const { start, end } of secretPlaces(text)) {
          if (start < last || end <= start || end > text.length) return false;
          last = end;
        }
        return true;
      }),
    );
  });
});

describe(".env files", () => {
  const name = fc.stringMatching(/^[A-Z][A-Z0-9_]{0,12}$/);

  it("any value, quoted, comes back as it was", async () => {
    const quoted = (value: string) => `"${value.replace(/[\\"]/g, "\\$&").replace(/\n/g, "\\n").replace(/\r/g, "\\r").replace(/\t/g, "\\t")}"`;
    await fc.assert(
      fc.property(fc.uniqueArray(fc.tuple(name, fc.string({ unit: "grapheme" })), { selector: ([each]) => each, maxLength: 6 }), (settings) => {
        const file = settings.map(([each, value]) => `${each}=${quoted(value)}`).join("\n");
        expect(readEnv(file)).toEqual(settings.map(([each, value]) => ({ name: each, value })));
      }),
    );
  });

  it("anything at all can be read", async () => {
    await fc.assert(fc.property(fc.string({ unit: fc.constantFrom("A", "=", '"', "'", "`", "\\", "\n", "\r", "#", " ", "$", "export "), maxLength: 60 }), (text) => Array.isArray(readEnv(text))), { numRuns: 2000 });
  });
});

describe("a path an agent gives", () => {
  // The rule in words, to hold the pattern to.
  const inTheRoom = (path: string) => {
    const inner = path.replace(/^\.?\/+/, "").replace(/\/+$/, "");
    return inner.length > 0 && !/[\\\p{Cc}]/u.test(inner.replace(/[\u007f-\u009f]/g, "")) && inner.split("/").every((part) => part !== "" && part !== "." && part !== "..");
  };
  const path = fc.string({ unit: fc.constantFrom("a", ".", "..", "/", "\\", "\n", "\u0000", " ", "é"), minLength: 1, maxLength: 12 });

  it("is taken when it stays in the room, and only then", async () => {
    await fc.assert(fc.property(path, (each) => RoomPath.safeParse(each).success === inTheRoom(each)), { numRuns: 5000 });
  });

  it("never leads out of the folder it's put in", async () => {
    await fc.assert(fc.property(path, (each) => {
      const read = RoomPath.safeParse(each);
      return !read.success || new URL(`file:///room/${read.data.split("/").map(encodeURIComponent).join("/")}`).pathname.startsWith("/room/");
    }), { numRuns: 2000 });
  });

  it("is answered at once, however long", () => {
    const started = process.threadCpuUsage().user;
    for (const each of ["a/".repeat(250), "./".repeat(250), `${"a".repeat(498)}\\`, `${"a/".repeat(248)}..`]) RoomPath.safeParse(each);
    expect((process.threadCpuUsage().user - started) / 1000).toBeLessThan(100);
  });
});

describe("a command's words", () => {
  it("come back as they were when they're quoted for a shell", async () => {
    const word = fc.string({ unit: fc.constantFrom("a", " ", '"', "\\", "$", "&", "\n", "é", "'") });
    await fc.assert(fc.property(fc.array(word, { minLength: 1, maxLength: 5 }), (words) => {
      expect(shellWords(words.map((each) => `'${each.replace(/'/g, `'\\''`)}'`).join(" "))).toEqual(words);
    }));
  });
});

describe("roles", () => {
  it("nobody can give a role that may do something they can't", async () => {
    for (const role of ROOM_ROLES)
      for (const given of [...assignableRoles(role), ...assignableMemberRoles(role)])
        for (const action of ROOM_ACTIONS) if (can(given, action)) expect(can(role, action), `${role} gives ${given}, who may ${action}`).toBe(true);
  });
});
