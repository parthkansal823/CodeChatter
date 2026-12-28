import { createCipheriv, createDecipheriv, createSecretKey, hkdfSync, randomBytes, type KeyObject } from "node:crypto";
import { deflateRawSync, inflateRawSync } from "node:zlib";

/**
 * What the database keeps of people's code, chat and keys is sealed here before it's written, and
 * opened after it's read (ADR 0013). DATA_KEY never goes near the database, so a copy of the
 * database, or a backup of it, can't be read without it.
 *
 *  - AES-256-GCM, so what was changed or cut short doesn't open.
 *  - Every kind of thing in every room (or organisation, or person's) has a key of its own, made
 *    from DATA_KEY. Something moved to another room's row doesn't open there.
 *  - `Sealed` types: a column that's sealed takes nothing else, and what's read from it is no use
 *    until it's opened. Forgetting either doesn't compile.
 *  - DATA_KEY can list several keys: the first seals, and all of them open. That's how it's changed.
 *  - What was written before there was a key opens as it is, and the API seals it in time.
 */

/** What's sealed. Never rename one: its name is part of the key. */
export type SealedKind =
  | "doc" // a live document's updates and snapshots, by document name
  | "checkpoint" // by room
  | "repository" // the files a room was imported with, by room
  | "chat" // by room
  | "notification" // the few words of a message or comment it quotes, by the person told
  | "trace" // what was asked of an AI and answered, by room
  | "variable" // an automation's, by room
  | "connection" // what an automation signs in with, by room
  | "trigger" // an automation webhook's token and secret, by room
  | "github-webhook" // by room
  | "github-token" // by person
  | "org-ai" // an organisation's AI key, by organisation
  | "org-sso" // an organisation's client secret at its identity provider, by organisation
  | "question" // in an organisation's bank, by organisation
  | "interview" // its questions with their answers and hidden tests, and the AI's reading of it, by room
  | "answer" // a candidate's, by interview
  | "interview-run" // what each test printed, by interview
  | "scorecard" // an interviewer's scores and notes, by interview
  | "file" // a room's binary file or a recording, in the object store, by its name there
  | "webhook" // an organisation's webhook secret, by organisation
  | "webhook-header" // what it signs in to its receiver with, by organisation
  | "webhook-url"; // where it goes: with Slack and Discord, whoever has the address may post. By organisation

declare const sealedAs: unique symbol;
export type SealedBytes<K extends SealedKind> = { readonly [sealedAs]: K; readonly as: "bytes" };
export type SealedText<K extends SealedKind> = { readonly [sealedAs]: K; readonly as: "text" };
/** JSON is sealed as one text, whatever `T` is. Never a string: that's how a sealed one is known. */
export type SealedJson<K extends SealedKind, T extends object> = { readonly [sealedAs]: K; readonly as: "json"; readonly of: T };
/** A row whose sealed columns have been opened. */
export type Opened<Row> = { [Column in keyof Row]: OpenedValue<Row[Column]> };
type OpenedValue<Value> = Value extends { readonly [sealedAs]: SealedKind; readonly as: "json"; readonly of: infer T } ? T : Value extends { readonly [sealedAs]: SealedKind; readonly as: "text" } ? string : Value;

/** Says what to do about it. Never has a key or any content in it. */
export class VaultError extends Error {
  override readonly name = "VaultError";
}

/**
 * Bytes: magic 4 · flags 1 · key id 4 · length before sealing 4 · iv 12 · tag 16 · the rest.
 * No Yjs update starts with two zeros and goes on (that's the empty one, two bytes long), and gzip
 * starts 1f 8b, so nothing written unsealed can be taken for something sealed.
 */
export const MAGIC = Buffer.from([0, 0, 0x43, 0x43]);
const PLAIN_HEADER = 13;
const HEADER = PLAIN_HEADER + 12 + 16;
const DEFLATED = 1;
/** Sealed bytes can't be compressed afterwards, so Postgres can't do it for us. */
const WORTH_DEFLATING = 256;
/** Text: "cc1:", the key id, ":", and the bytes above in base64url. */
const TEXT = /^cc1:([0-9a-f]{8}):([\w-]+)$/;

type Master = { id: Buffer; secret: string };

export class Vault {
  private readonly masters: Master[];
  private readonly keys = new Map<string, KeyObject>();

  /** `dataKey` as in DATA_KEY: one key of 32 characters or more, or several with commas between, the newest first. */
  constructor(dataKey = "") {
    const secrets = dataKey.split(",").map((one) => one.trim()).filter(Boolean);
    if (secrets.some((one) => one.length < 32)) throw new VaultError("DATA_KEY must be at least 32 characters (each key, if there are several).");
    this.masters = [...new Set(secrets)].map((secret) => ({ secret, id: Buffer.from(hkdfSync("sha256", secret, "codechatter data", "key id", 4)) }));
    if (new Set(this.ids).size !== this.masters.length) throw new VaultError("Two of the keys in DATA_KEY can't be told apart. Make a new one in place of the first.");
  }

  /** False without a DATA_KEY: things are then written as they are (development only). */
  get on(): boolean {
    return this.masters.length > 0;
  }

  /** The keys it has, the one that seals first. An id says nothing about its key. */
  get ids(): string[] {
    return this.masters.map((master) => master.id.toString("hex"));
  }

  sealBytes<K extends SealedKind>(kind: K, of: string, plain: Uint8Array): SealedBytes<K> {
    return (this.on ? this.seal(kind, of, plain) : plain) as unknown as SealedBytes<K>;
  }

  openBytes<K extends SealedKind>(kind: K, of: string, stored: SealedBytes<K>): Uint8Array {
    const bytes = stored as unknown as Uint8Array;
    return isSealed(bytes) ? this.open(kind, of, bytes) : bytes;
  }

  sealText<K extends SealedKind>(kind: K, of: string, plain: string): SealedText<K> {
    if (!this.on) return plain as unknown as SealedText<K>;
    const sealed = this.seal(kind, of, Buffer.from(plain, "utf8"));
    return `cc1:${this.ids[0]}:${sealed.toString("base64url")}` as unknown as SealedText<K>;
  }

  openText<K extends SealedKind>(kind: K, of: string, stored: SealedText<K>): string {
    const text = stored as unknown as string;
    const sealed = TEXT.exec(text);
    if (!sealed) return text;
    const bytes = Buffer.from(sealed[2]!, "base64url");
    return isSealed(bytes) ? Buffer.from(this.open(kind, of, bytes)).toString("utf8") : text;
  }

  sealJson<K extends SealedKind, T extends object>(kind: K, of: string, plain: T): SealedJson<K, T> {
    return (this.on ? this.sealText(kind, of, JSON.stringify(plain)) : plain) as unknown as SealedJson<K, T>;
  }

  openJson<K extends SealedKind, T extends object>(kind: K, of: string, stored: SealedJson<K, T>): T {
    const json = stored as unknown as T | string;
    return typeof json === "string" ? (JSON.parse(this.openText(kind, of, json as unknown as SealedText<K>)) as T) : json;
  }

  /** For a list, where one that can't be opened shouldn't hide the rest. */
  readText<K extends SealedKind, Otherwise extends string | null>(kind: K, of: string, stored: SealedText<K>, otherwise: Otherwise): string | Otherwise {
    try {
      return this.openText(kind, of, stored);
    } catch (error) {
      if (error instanceof VaultError) return otherwise;
      throw error;
    }
  }

  private seal(kind: SealedKind, of: string, plain: Uint8Array): Buffer {
    const master = this.masters[0]!;
    // Images and video are compressed already, and megabytes of trying would hold everyone up.
    const deflated = kind !== "file" && plain.byteLength >= WORTH_DEFLATING ? deflateRawSync(plain, { level: 1 }) : null;
    const smaller = deflated !== null && deflated.byteLength < plain.byteLength;
    const header = Buffer.alloc(PLAIN_HEADER);
    MAGIC.copy(header);
    header.writeUInt8(smaller ? DEFLATED : 0, 4);
    master.id.copy(header, 5);
    header.writeUInt32BE(plain.byteLength, 9);
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.keyFor(master, kind, of), iv);
    cipher.setAAD(header);
    const body = Buffer.concat([cipher.update(smaller ? deflated : plain), cipher.final()]);
    return Buffer.concat([header, iv, cipher.getAuthTag(), body]);
  }

  private open(kind: SealedKind, of: string, stored: Uint8Array): Uint8Array {
    const sealed = Buffer.from(stored.buffer, stored.byteOffset, stored.byteLength);
    const id = sealed.subarray(5, 9);
    const master = this.masters.find((one) => one.id.equals(id));
    if (!master) throw new VaultError(`This was sealed with another DATA_KEY (its id is ${id.toString("hex")}). Add that key after the current one: DATA_KEY=current,old.`);
    let plain: Buffer;
    try {
      const decipher = createDecipheriv("aes-256-gcm", this.keyFor(master, kind, of), sealed.subarray(PLAIN_HEADER, PLAIN_HEADER + 12), { authTagLength: 16 });
      decipher.setAAD(sealed.subarray(0, PLAIN_HEADER));
      decipher.setAuthTag(sealed.subarray(PLAIN_HEADER + 12, HEADER));
      plain = Buffer.concat([decipher.update(sealed.subarray(HEADER)), decipher.final()]);
    } catch {
      throw new VaultError(`A sealed ${kind} was changed, or belongs somewhere else, so it can't be opened.`);
    }
    const length = sealed.readUInt32BE(9);
    return sealed.readUInt8(4) === DEFLATED ? inflateRawSync(plain, { maxOutputLength: Math.max(1, length) }) : plain;
  }

  private keyFor(master: Master, kind: SealedKind, of: string): KeyObject {
    const name = `${master.id.toString("hex")}\0${kind}\0${of}`;
    const known = this.keys.get(name);
    if (known) return known;
    const key = createSecretKey(Buffer.from(hkdfSync("sha256", master.secret, "codechatter data", `${kind}\0${of}`, 32)));
    // The oldest goes first: making one again takes microseconds.
    if (this.keys.size >= 2_000) this.keys.delete(this.keys.keys().next().value!);
    this.keys.set(name, key);
    return key;
  }
}

/** The first bytes to read of something, to know which key it's sealed with. */
export const SEALED_START = HEADER;

/** The id of the key that something is sealed with, from its first bytes; null when it isn't sealed. */
export function sealedWith(start: Uint8Array): string | null {
  return isSealed(start) ? Buffer.from(start.subarray(5, 9)).toString("hex") : null;
}

function isSealed(bytes: Uint8Array): boolean {
  return bytes.byteLength >= HEADER && MAGIC.every((byte, i) => bytes[i] === byte);
}
