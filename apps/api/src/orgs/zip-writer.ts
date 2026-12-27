/**
 * A ZIP written as it's made, one entry at a time, so an archive of any size takes no more memory than its largest entry in hand and
 * a line for each file. Where the sizes or the number of files pass what plain ZIP can say, it says it in ZIP64, which every unzipper
 * of the last twenty years reads. One entry may be up to 4 GB.
 */
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import { crc32, createDeflateRaw, deflateRaw } from "node:zlib";

const deflate = promisify(deflateRaw);
const MAX_32 = 0xffffffff;
const MAX_16 = 0xffff;
const UTF8_NAME = 0x0800;
/** The entry's sizes come after it, as they aren't known before. */
const SIZES_AFTER = 0x0008;
const STORED = 0;
const DEFLATED = 8;

export type ZipData = string | Uint8Array | AsyncIterable<string | Uint8Array>;

/** MS-DOS time and date fields, in UTC: two-second steps, from 1980. */
function dosTime(date: Date): { time: number; day: number } {
  const year = Math.min(2107, Math.max(1980, date.getUTCFullYear()));
  return {
    time: (date.getUTCHours() << 11) | (date.getUTCMinutes() << 5) | (date.getUTCSeconds() >> 1),
    day: ((year - 1980) << 9) | ((date.getUTCMonth() + 1) << 5) | date.getUTCDate(),
  };
}

export class ZipWriter {
  private readonly central: Buffer[] = [];
  private entries = 0;
  /** How far into the archive the next byte goes. */
  private offset: number;

  /**
   * `write` settles when it can take more, and rejects to stop the archive. `startsAt` is for what comes before the archive in the
   * same output, and for trying the large sizes without writing them.
   */
  constructor(
    private readonly write: (chunk: Buffer) => Promise<void>,
    options: { startsAt?: number } = {},
  ) {
    this.offset = options.startsAt ?? 0;
  }

  get bytes(): number {
    return this.offset;
  }

  private async push(chunk: Buffer): Promise<void> {
    this.offset += chunk.length;
    await this.write(chunk);
  }

  /** A file, compressed unless that makes it larger. The path is the caller's to make safe (zip-paths.ts), and to use once. */
  async add(path: string, data: ZipData, modified: Date = new Date()): Promise<void> {
    const name = Buffer.from(path, "utf8");
    if (name.length === 0 || name.length > MAX_16) throw new RangeError("A zip entry needs a name of up to 65,535 bytes.");
    const at = this.offset;
    if (typeof data === "string" || data instanceof Uint8Array) {
      const raw = typeof data === "string" ? Buffer.from(data, "utf8") : Buffer.from(data.buffer, data.byteOffset, data.byteLength);
      if (raw.length >= MAX_32) throw new RangeError("One file in the zip can be up to 4 GB.");
      const packed = raw.length > 0 ? await deflate(raw) : raw;
      const smaller = packed.length < raw.length;
      const body = smaller ? packed : raw;
      const entry = { name, at, modified, flags: UTF8_NAME, method: smaller ? DEFLATED : STORED, crc: crc32(raw), packed: body.length, size: raw.length };
      await this.push(this.local(entry));
      if (body.length > 0) await this.push(body);
      this.list(entry);
      return;
    }
    let crc = 0;
    let size = 0;
    let packed = 0;
    const flags = UTF8_NAME | SIZES_AFTER;
    await this.push(this.local({ name, at, modified, flags, method: DEFLATED, crc: 0, packed: 0, size: 0 }));
    await pipeline(
      Readable.from(
        (async function* () {
          for await (const part of data) {
            const chunk = typeof part === "string" ? Buffer.from(part, "utf8") : part;
            if (chunk.length === 0) continue;
            crc = crc32(chunk, crc);
            size += chunk.length;
            if (size >= MAX_32) throw new RangeError("One file in the zip can be up to 4 GB.");
            yield chunk;
          }
        })(),
        { objectMode: false },
      ),
      createDeflateRaw(),
      async (source: AsyncIterable<Buffer>) => {
        for await (const chunk of source) {
          packed += chunk.length;
          if (packed >= MAX_32) throw new RangeError("One file in the zip can be up to 4 GB.");
          await this.push(chunk);
        }
      },
    );
    const after = Buffer.alloc(16);
    after.writeUInt32LE(0x08074b50, 0);
    after.writeUInt32LE(crc, 4);
    after.writeUInt32LE(packed, 8);
    after.writeUInt32LE(size, 12);
    await this.push(after);
    this.list({ name, at, modified, flags, method: DEFLATED, crc, packed, size });
  }

  /** The list of what's in it, which is what makes it a zip: one that stops before this opens nowhere, so it can't pass for whole. */
  async finish(): Promise<void> {
    const start = this.offset;
    for (const header of this.central.splice(0)) await this.push(header);
    const size = this.offset - start;
    if (this.entries >= MAX_16 || start >= MAX_32 || size >= MAX_32) {
      const end = this.offset;
      const wide = Buffer.alloc(56 + 20);
      wide.writeUInt32LE(0x06064b50, 0);
      wide.writeBigUInt64LE(44n, 4); // what's left of this record
      wide.writeUInt16LE(45, 12);
      wide.writeUInt16LE(45, 14);
      wide.writeBigUInt64LE(BigInt(this.entries), 24);
      wide.writeBigUInt64LE(BigInt(this.entries), 32);
      wide.writeBigUInt64LE(BigInt(size), 40);
      wide.writeBigUInt64LE(BigInt(start), 48);
      wide.writeUInt32LE(0x07064b50, 56); // and where to find it
      wide.writeBigUInt64LE(BigInt(end), 64);
      wide.writeUInt32LE(1, 72);
      await this.push(wide);
    }
    const last = Buffer.alloc(22);
    last.writeUInt32LE(0x06054b50, 0);
    last.writeUInt16LE(Math.min(this.entries, MAX_16), 8);
    last.writeUInt16LE(Math.min(this.entries, MAX_16), 10);
    last.writeUInt32LE(Math.min(size, MAX_32), 12);
    last.writeUInt32LE(Math.min(start, MAX_32), 16);
    await this.push(last);
  }

  private local(entry: Entry): Buffer {
    const { time, day } = dosTime(entry.modified);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(entry.flags, 6);
    header.writeUInt16LE(entry.method, 8);
    header.writeUInt16LE(time, 10);
    header.writeUInt16LE(day, 12);
    header.writeUInt32LE(entry.crc, 14);
    header.writeUInt32LE(entry.packed, 18);
    header.writeUInt32LE(entry.size, 22);
    header.writeUInt16LE(entry.name.length, 26);
    return Buffer.concat([header, entry.name]);
  }

  private list(entry: Entry): void {
    const { time, day } = dosTime(entry.modified);
    const far = entry.at >= MAX_32;
    const header = Buffer.alloc(46);
    header.writeUInt32LE(0x02014b50, 0);
    header.writeUInt16LE(far ? 45 : 20, 4);
    header.writeUInt16LE(far ? 45 : 20, 6);
    header.writeUInt16LE(entry.flags, 8);
    header.writeUInt16LE(entry.method, 10);
    header.writeUInt16LE(time, 12);
    header.writeUInt16LE(day, 14);
    header.writeUInt32LE(entry.crc, 16);
    header.writeUInt32LE(entry.packed, 20);
    header.writeUInt32LE(entry.size, 24);
    header.writeUInt16LE(entry.name.length, 28);
    header.writeUInt16LE(far ? 12 : 0, 30);
    header.writeUInt32LE(far ? MAX_32 : entry.at, 42);
    const wide = Buffer.alloc(far ? 12 : 0);
    if (far) {
      wide.writeUInt16LE(0x0001, 0);
      wide.writeUInt16LE(8, 2);
      wide.writeBigUInt64LE(BigInt(entry.at), 4);
    }
    this.central.push(Buffer.concat([header, entry.name, wide]));
    this.entries += 1;
  }
}

type Entry = { name: Buffer; at: number; modified: Date; flags: number; method: number; crc: number; packed: number; size: number };
