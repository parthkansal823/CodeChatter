// Made-up inputs (fast-check) for the API's guards: which addresses it calls for people, what its log keeps, a preview's path, and names in a zip.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import { addressBlockReason, BlockedTargetError, InvalidTargetError, vetTarget } from "../http-studio/ssrf-guard.js";
import { cleanName, ZipPaths } from "../orgs/zip-paths.js";
import { previewPath } from "../runner/preview-path.js";
import { sealToken, openToken } from "../vault/token-box.js";
import { logUrl } from "./log-request.js";

const byte = fc.nat(255);
const inside = fc.oneof(
  fc.tuple(fc.constant(10), byte, byte, byte),
  fc.tuple(fc.constant(127), byte, byte, byte),
  fc.tuple(fc.constant(172), fc.integer({ min: 16, max: 31 }), byte, byte),
  fc.tuple(fc.constant(192), fc.constant(168), byte, byte),
  fc.tuple(fc.constant(169), fc.constant(254), byte, byte),
  fc.tuple(fc.constant(100), fc.integer({ min: 64, max: 127 }), byte, byte),
  fc.tuple(fc.constant(0), byte, byte, byte),
);
const hex = (a: number, b: number) => ((a << 8) | b).toString(16);

describe("our own network can't be reached for somebody", () => {
  it("however an address inside is written", async () => {
    await fc.assert(
      fc.property(inside, ([a, b, c, d]) => {
        const dotted = `${a}.${b}.${c}.${d}`;
        const [high, low] = [hex(a, b), hex(c, d)];
        for (const written of [dotted, `::ffff:${dotted}`, `[::ffff:${high}:${low}]`, `0:0:0:0:0:FFFF:${high}:${low}`, `::${dotted}`, `64:ff9b::${dotted}`, `2002:${high}:${low}::1`, `fe80::${high}%eth0`, `fd${high.padStart(4, "0").slice(2)}::1`])
          expect(addressBlockReason(written), written).not.toBeNull();
      }),
      { numRuns: 2000 },
    );
  });

  it("nor through an address in the URL that a browser would read as one inside", async () => {
    const asked = { count: 0 };
    const resolve = async (host: string) => {
      asked.count += 1;
      return [{ address: host, family: 4 }];
    };
    await fc.assert(
      fc.asyncProperty(inside, fc.constantFrom("number", "hex", "octal", "short", "dotted"), async ([a, b, c, d], how) => {
        const whole = ((a << 24) | (b << 16) | (c << 8) | d) >>> 0;
        const host = { number: String(whole), hex: `0x${whole.toString(16)}`, octal: [a, b, c, d].map((each) => `0${each.toString(8)}`).join("."), short: `${a}.${((b << 16) | (c << 8) | d) >>> 0}`, dotted: `${a}.${b}.${c}.${d}` }[how];
        await expect(vetTarget(`http://${host}/`, resolve), host).rejects.toSatisfy((error) => error instanceof BlockedTargetError || error instanceof InvalidTargetError);
      }),
      { numRuns: 1000 },
    );
  });
});

describe("the log", () => {
  it("never has what an address keeps secret", async () => {
    // As ours are made: random bytes in hex or base64url.
    const secret = fc.uint8Array({ minLength: 16, maxLength: 32 }).chain((bytes) => fc.constantFrom(Buffer.from(bytes).toString("hex"), Buffer.from(bytes).toString("base64url"))).filter((each) => !/^[a-z-]+$/.test(each));
    await fc.assert(
      fc.property(secret, fc.constantFrom("/api/published/a/b/", "/api/hooks/", "/invite/", "/api/x?token=", "/api/x?q=hello&code=", "/a??t="), (key, before) => !logUrl(`${before}${key}`).includes(key)),
      { numRuns: 2000 },
    );
  });
});

describe("a preview's path", () => {
  it("never leads to the rest of the runner", async () => {
    const piece = fc.constantFrom("..", "/", "\\", "%2e", "%2E%2e", "%2f", "%5c", ".", "a", "?", "#", "//", "\t", "\n", "@", ":", "terminals");
    await fc.assert(
      fc.property(fc.array(piece, { maxLength: 9 }), (pieces) => {
        const path = previewPath("ROOM", 3000, pieces.join(""));
        return path === null || new URL(path, "http://runner").href.startsWith("http://runner/rooms/ROOM/preview/3000/");
      }),
      { numRuns: 4000 },
    );
  });
});

describe("names in a zip", () => {
  const name = fc.oneof(fc.string({ unit: "binary", maxLength: 300 }), fc.constantFrom("..", ".", "con", "NUL.txt", "a.", "a ", "...", "C:", "é".repeat(200)));

  it("stay in their folder, fit, and are all different", async () => {
    await fc.assert(
      fc.property(fc.array(fc.array(name, { minLength: 1, maxLength: 3 }), { maxLength: 12 }), (files) => {
        const paths = new ZipPaths();
        const made = files.map((parts) => paths.file(parts.join("/")));
        expect(new Set(made.map((path) => path.toLowerCase())).size).toBe(made.length);
        for (const part of made.flatMap((path) => path.split("/"))) {
          expect(["", ".", ".."]).not.toContain(part);
          expect(Buffer.byteLength(part)).toBeLessThanOrEqual(255);
          expect(part).not.toMatch(/[<>:"\\|?*\p{Cc}\p{Cs}]|[. ]$/u);
        }
      }),
      { numRuns: 1000 },
    );
  });

  it("is the same when it's cleaned again", async () => {
    await fc.assert(fc.property(name, (each) => cleanName(cleanName(each)) === cleanName(each)), { numRuns: 2000 });
  });
});

describe("a sealed token", () => {
  it("opens as it was, and not at all once a letter of it is changed", async () => {
    await fc.assert(
      fc.property(fc.string({ minLength: 1, maxLength: 80 }), fc.nat(), fc.nat(4), (token, at, kind) => {
        const sealed = sealToken("a secret of the server's", token);
        expect(openToken("a secret of the server's", sealed)).toBe(token);
        const parts = sealed.split(".");
        // The seal cut short is the one that matters: a shorter one is easier to guess.
        if (kind === 0) parts[2] = Buffer.from(parts[2]!, "base64url").subarray(0, 4 + (at % 12)).toString("base64url");
        else {
          const part = 1 + (at % 3);
          const bytes = Buffer.from(parts[part]!, "base64url");
          bytes[at % bytes.length]! ^= 1 << (kind - 1);
          parts[part] = bytes.toString("base64url");
        }
        expect(openToken("a secret of the server's", parts.join("."))).toBeNull();
      }),
      { numRuns: 300 },
    );
  });
});
