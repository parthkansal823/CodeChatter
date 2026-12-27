import { dataKeyProblem, Vault, VaultError, type SealedBytes, type SealedText } from "@codechatter/db";
import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";

const KEY = "a".repeat(40);
const OLD = "b".repeat(40);
const raw = (sealed: SealedBytes<"doc">) => sealed as unknown as Uint8Array;
const DOC = "room:ABC123:files";

describe("the vault", () => {
  it("gives back what was sealed, short or long, text or bytes", () => {
    const vault = new Vault(KEY);
    for (const text of ["", "a", "ab".repeat(5_000), "नमस्ते 🚀", "\0\0CC"]) expect(vault.openText("chat", "ABC123", vault.sealText("chat", "ABC123", text))).toBe(text);
    for (const bytes of [Buffer.alloc(0), randomBytes(10), randomBytes(100_000), Buffer.alloc(100_000, 7)]) expect(Buffer.from(vault.openBytes("doc", DOC, vault.sealBytes("doc", DOC, bytes))).equals(bytes)).toBe(true);
  });

  it("shows nothing of it, and never seals the same twice alike", () => {
    const vault = new Vault(KEY);
    const code = "const password = 'dragonfly';\n".repeat(30);
    const one = vault.sealBytes("doc", DOC, Buffer.from(code));
    const two = vault.sealBytes("doc", DOC, Buffer.from(code));
    expect(Buffer.from(raw(one)).includes("dragonfly")).toBe(false);
    expect(Buffer.from(raw(one)).equals(Buffer.from(raw(two)))).toBe(false);
    // Compressed first, as it can't be afterwards.
    expect(raw(one).length).toBeLessThan(code.length / 4);
  });

  it("doesn't open in another room, as another kind of thing, or when a byte is changed", () => {
    const vault = new Vault(KEY);
    const sealed = vault.sealBytes("doc", DOC, Buffer.from("secret"));
    expect(() => vault.openBytes("doc", "room:OTHER1:files", sealed)).toThrow(VaultError);
    expect(() => vault.openBytes("checkpoint", DOC, sealed as unknown as SealedBytes<"checkpoint">)).toThrow(VaultError);
    for (let i = 4; i < raw(sealed).length; i++) {
      const changed = Uint8Array.from(raw(sealed));
      changed[i]! ^= 1;
      expect(() => vault.openBytes("doc", DOC, changed as unknown as SealedBytes<"doc">), `byte ${i}`).toThrow(VaultError);
    }
    expect(() => vault.openBytes("doc", DOC, raw(sealed).slice(0, -1) as unknown as SealedBytes<"doc">)).toThrow(VaultError);
  });

  it("opens with an older key, seals with the first, and says which key is missing", () => {
    const before = new Vault(OLD);
    const sealed = before.sealText("chat", "ABC123", "hello");
    const changing = new Vault(`${KEY}, ${OLD}`);
    expect(changing.openText("chat", "ABC123", sealed)).toBe("hello");
    expect(String(changing.sealText("chat", "ABC123", "new"))).toContain(`cc1:${new Vault(KEY).ids[0]}:`);
    expect(() => new Vault(KEY).openText("chat", "ABC123", sealed)).toThrow(before.ids[0]);
    expect(new Vault(KEY).readText("chat", "ABC123", sealed, "can't")).toBe("can't");
    // Never a key or its text in the message.
    try {
      new Vault(KEY).openText("chat", "ABC123", sealed);
    } catch (error) {
      expect(String(error)).not.toMatch(/a{8}|b{8}|hello/);
    }
  });

  it("reads what was written before there was a key, and can't take it for something sealed", () => {
    const vault = new Vault(KEY);
    // A Yjs update with nothing in it, the only one that starts with two zeros, and one that writes "hi".
    for (const update of [Uint8Array.of(0, 0), Uint8Array.of(1, 1, 1, 0, 4, 1, 1, 116, 2, 104, 105, 0)]) expect(vault.openBytes("doc", DOC, update as unknown as SealedBytes<"doc">)).toEqual(update);
    for (const text of ["hello", "cc1:", "cc1:deadbeef:hello", "cc1:zz"]) expect(vault.openText("chat", "ABC123", text as unknown as SealedText<"chat">)).toBe(text);
  });

  it("without a key writes things as they are, and won't take what's sealed for text", () => {
    const off = new Vault("");
    expect(off.on).toBe(false);
    expect(String(off.sealText("chat", "ABC123", "hello"))).toBe("hello");
    expect(() => off.openText("chat", "ABC123", new Vault(KEY).sealText("chat", "ABC123", "hello"))).toThrow(VaultError);
  });

  it("seals JSON as one text, and knows a sealed one from one written before there was a key", () => {
    const vault = new Vault(KEY);
    const value = [{ id: "a", input: "dragonfly", expected: null }];
    const sealed = vault.sealJson("question", "org1", value);
    expect(typeof sealed).toBe("string");
    expect(JSON.stringify(sealed)).not.toMatch(/dragonfly|expected/);
    // As a `jsonb` column gives it back.
    const back = JSON.parse(JSON.stringify(sealed)) as typeof sealed;
    expect(vault.openJson("question", "org1", back)).toEqual(value);
    expect(() => vault.openJson("question", "org2", back)).toThrow(VaultError);
    const before = new Vault("").sealJson("question", "org1", value);
    expect(before).toEqual(value);
    expect(vault.openJson("question", "org1", before)).toEqual(value);
  });

  it("refuses a short key", () => {
    expect(() => new Vault("short")).toThrow(/32 characters/);
    expect(() => new Vault(`${KEY},short`)).toThrow(/32 characters/);
  });
});

describe("starting with the wrong key", () => {
  const used = (key: string) => ({ id: new Vault(key).ids[0]!, firstUsedAt: new Date("2026-12-27T00:00:00Z") });

  it("is refused, saying which key to put back", () => {
    expect(dataKeyProblem(new Vault(KEY), [used(OLD)], false)).toContain(`${used(OLD).id} (first used 2026-12-27)`);
    expect(dataKeyProblem(new Vault(""), [used(OLD)], false)).toContain("DATA_KEY isn't set");
    expect(dataKeyProblem(new Vault(`${KEY},${OLD}`), [used(OLD), used(KEY)], true)).toBeNull();
  });

  it("needs one in production, and not in development", () => {
    expect(dataKeyProblem(new Vault(""), [], true)).toContain("openssl rand -hex 32");
    expect(dataKeyProblem(new Vault(""), [], false)).toBeNull();
    expect(dataKeyProblem(new Vault(KEY), [], true)).toBeNull();
  });
});
