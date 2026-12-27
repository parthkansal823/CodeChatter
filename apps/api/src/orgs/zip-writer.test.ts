/** The streaming ZIP, read back entry by entry: contents, sizes said after an entry, the 64-bit fields, and stopping half way. */
import { createHash } from "node:crypto";
import { crc32, inflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";

import { ZipWriter, type ZipData } from "./zip-writer.js";

type Read = { path: string; data: Buffer; method: number; modified: number };

/** Reads it the way an unzipper does, from the end, and checks each local header, size and checksum against the list. */
function readZip(bytes: Buffer, startsAt = 0): Read[] {
  const end = bytes.length - 22;
  expect(bytes.readUInt32LE(end)).toBe(0x06054b50);
  let count = bytes.readUInt16LE(end + 10);
  let size = bytes.readUInt32LE(end + 12);
  let start = bytes.readUInt32LE(end + 16);
  if (count === 0xffff || start === 0xffffffff) {
    expect(bytes.readUInt32LE(end - 20)).toBe(0x07064b50);
    const wide = Number(bytes.readBigUInt64LE(end - 20 + 8)) - startsAt;
    expect(bytes.readUInt32LE(wide)).toBe(0x06064b50);
    count = Number(bytes.readBigUInt64LE(wide + 32));
    size = Number(bytes.readBigUInt64LE(wide + 40));
    start = Number(bytes.readBigUInt64LE(wide + 48));
    expect(start - startsAt + size).toBe(wide);
  } else expect(start - startsAt + size).toBe(end);
  const out: Read[] = [];
  let at = start - startsAt;
  for (let i = 0; i < count; i += 1) {
    expect(bytes.readUInt32LE(at)).toBe(0x02014b50);
    const [flags, method] = [bytes.readUInt16LE(at + 8), bytes.readUInt16LE(at + 10)];
    const [crc, packed, plain] = [bytes.readUInt32LE(at + 16), bytes.readUInt32LE(at + 20), bytes.readUInt32LE(at + 24)];
    const [nameLength, extraLength] = [bytes.readUInt16LE(at + 28), bytes.readUInt16LE(at + 30)];
    const path = bytes.subarray(at + 46, at + 46 + nameLength).toString("utf8");
    let local = bytes.readUInt32LE(at + 42);
    if (local === 0xffffffff) {
      const extra = at + 46 + nameLength;
      expect([bytes.readUInt16LE(extra), bytes.readUInt16LE(extra + 2)]).toEqual([1, 8]);
      local = Number(bytes.readBigUInt64LE(extra + 4));
    }
    local -= startsAt;
    expect(bytes.readUInt32LE(local)).toBe(0x04034b50);
    expect(bytes.readUInt16LE(local + 6)).toBe(flags);
    expect(flags & 0x0800).toBe(0x0800);
    const from = local + 30 + bytes.readUInt16LE(local + 26);
    expect(bytes.subarray(local + 30, from).toString("utf8")).toBe(path);
    const body = bytes.subarray(from, from + packed);
    if (flags & 0x0008) {
      expect([0, 4, 8, 12].map((o) => bytes.readUInt32LE(from + packed + o))).toEqual([0x08074b50, crc, packed, plain]);
    } else expect([14, 18, 22].map((o) => bytes.readUInt32LE(local + o))).toEqual([crc, packed, plain]);
    const data = method === 8 ? inflateRawSync(body) : body;
    expect(data.length).toBe(plain);
    expect(crc32(data)).toBe(crc);
    out.push({ path, data, method, modified: bytes.readUInt32LE(at + 12) });
    at += 46 + nameLength + extraLength;
  }
  return out;
}

async function made(entries: Array<[string, ZipData]>, startsAt = 0): Promise<Buffer> {
  const chunks: Buffer[] = [];
  const zip = new ZipWriter(async (chunk) => void chunks.push(chunk), { startsAt });
  for (const [path, data] of entries) await zip.add(path, data, new Date("2026-12-27T10:20:30Z"));
  await zip.finish();
  const bytes = Buffer.concat(chunks);
  expect(zip.bytes - startsAt).toBe(bytes.length);
  return bytes;
}

async function* parts(...values: Array<string | Uint8Array>) {
  yield* values;
}
/** Bytes that don't compress, the same each time. */
const noise = (length: number) => createHash("shake256", { outputLength: length }).update("noise").digest();

describe("ZipWriter", () => {
  it("reads back what went in, compressed only where that helps", async () => {
    const files = readZip(await made([["a.txt", "hello ".repeat(500)], ["empty", ""], ["deep/नमस्ते 🎉.bin", noise(3000)]]));
    expect(files.map(({ path, method }) => [path, method])).toEqual([["a.txt", 8], ["empty", 0], ["deep/नमस्ते 🎉.bin", 0]]);
    expect(files[0]!.data.toString()).toBe("hello ".repeat(500));
    expect(files[1]!.data.length).toBe(0);
    expect(files[2]!.data.equals(noise(3000))).toBe(true);
    // 27 December 2026, 10:20:30
    expect(files[0]!.modified).toBe((((46 << 9) | (12 << 5) | 27) << 16) | ((10 << 11) | (20 << 5) | 15));
  });

  it("takes an entry as it comes, with its sizes after it", async () => {
    const files = readZip(await made([["log.csv", parts("one,", "", "two\n", noise(200_000))], ["none", parts()], ["after", "x"]]));
    expect(files[0]!.data.equals(Buffer.concat([Buffer.from("one,two\n"), noise(200_000)]))).toBe(true);
    expect(files[1]!.data.length).toBe(0);
    expect(files[2]!.data.toString()).toBe("x");
  });

  it("is a zip with nothing in it", async () => {
    expect(readZip(await made([]))).toEqual([]);
  });

  it("says in 64 bits where an entry is, past 4 GB", async () => {
    const startsAt = 0xffffffff - 40;
    const files = readZip(await made([["before", "a"], ["past", parts("bb")], ["further", "ccc"]], startsAt), startsAt);
    expect(files.map(({ path, data }) => `${path}=${data}`)).toEqual(["before=a", "past=bb", "further=ccc"]);
  });

  it("and how many there are, past 65,535", async () => {
    for (const count of [65_534, 65_535, 65_540]) {
      const chunks: Buffer[] = [];
      const zip = new ZipWriter(async (chunk) => void chunks.push(chunk));
      for (let i = 0; i < count; i += 1) await zip.add(`${i}`, "");
      await zip.finish();
      const bytes = Buffer.concat(chunks);
      expect(bytes.includes(Buffer.from([0x50, 0x4b, 0x06, 0x06]))).toBe(count >= 65_535);
      expect(bytes.length).toBeGreaterThan(count * 76);
      if (count === 65_540) {
        // Reading every entry with its checks takes long: the first and the last say enough.
        const wide = bytes.length - 22 - 20 - 56;
        expect(Number(bytes.readBigUInt64LE(wide + 32))).toBe(count);
        expect(bytes.readUInt16LE(bytes.length - 12)).toBe(0xffff);
      }
    }
  }, 60_000);

  it("waits for each piece to be taken, and stops when it can't be", async () => {
    let writing = 0;
    let most = 0;
    const zip = new ZipWriter(async () => {
      most = Math.max(most, (writing += 1));
      await new Promise((resolve) => setTimeout(resolve, 1));
      writing -= 1;
    });
    await zip.add("a", parts(noise(300_000)));
    await zip.finish();
    expect(most).toBe(1);

    let taken = 0;
    let given = 0;
    const cut = new ZipWriter(async () => {
      if ((taken += 1) > 3) throw new Error("gone");
    });
    const endless = (async function* () {
      for (;;) {
        given += 1;
        yield noise(50_000);
      }
    })();
    await expect(cut.add("endless", endless)).rejects.toThrow("gone");
    expect(given).toBeLessThan(50);
  });

  it("passes on what went wrong with where the data came from", async () => {
    const zip = new ZipWriter(async () => {});
    await expect(zip.add("a", (async function* () { yield "x"; throw new Error("the database went"); })())).rejects.toThrow("the database went");
    await expect(zip.add("", "x")).rejects.toThrow(RangeError);
  });
});
