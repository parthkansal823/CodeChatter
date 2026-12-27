import type { HttpStreamLine } from "@codechatter/contracts";
import { createServer, get, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { PassThrough, Readable } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";

import { eventLines, writeLines } from "./event-relay.js";

const limits = { ms: 5000, bytes: 1000 };
const relay = (body: Readable, patch: Partial<Parameters<typeof eventLines>[1]> = {}) => eventLines(body, { limits, signal: new AbortController().signal, started: performance.now(), ...patch });

async function read(lines: AsyncIterable<HttpStreamLine>) {
  let text = "";
  let reason: string | undefined;
  for await (const line of lines) {
    if (line.type === "text") text += line.text;
    if (line.type === "end") reason = line.end.reason;
  }
  return { text, reason };
}

describe("eventLines", () => {
  it("passes on what comes until the server ends it, characters cut in two included", async () => {
    const bytes = Buffer.from("data: 你好\n\n");
    expect(await read(relay(Readable.from([bytes.subarray(0, 7), bytes.subarray(7)])))).toEqual({ text: "data: 你好\n\n", reason: "server" });
  });

  it("stops at the size, having passed on what fits, and lets the server go", async () => {
    const body = new PassThrough();
    body.write("x".repeat(990));
    setTimeout(() => body.write("y".repeat(50)), 10);
    const { text, reason } = await read(relay(body));
    expect(text).toBe("x".repeat(990) + "y".repeat(10));
    expect(reason).toBe("size");
    expect(body.destroyed).toBe(true);
  });

  it("stops at the time, and when their rights change", async () => {
    const slow = new PassThrough();
    expect(await read(relay(slow, { limits: { ...limits, ms: 30 } }))).toEqual({ text: "", reason: "time" });
    expect(slow.destroyed).toBe(true);

    const over = new AbortController();
    setTimeout(() => over.abort("access"), 10);
    expect((await read(relay(new PassThrough(), { signal: over.signal }))).reason).toBe("access");
    // Already so when it starts.
    expect((await read(relay(new PassThrough(), { signal: over.signal }))).reason).toBe("access");
  });

  it("says when the connection broke", async () => {
    const body = new PassThrough();
    setTimeout(() => body.destroy(new Error("ECONNRESET")), 10);
    expect((await read(relay(body))).reason).toBe("broken");
  });
});

describe("writeLines", () => {
  let server: Server | null = null;
  afterEach(() => void server?.close());

  it("answers with a line for the head, the text and the end, as they come", async () => {
    const body = new PassThrough();
    body.write("data: one\n\n");
    server = createServer((_req, res) => void writeLines(res, { target: "internet", status: 200, statusText: "OK", headers: [], firstByteMs: 3 }, relay(body)));
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
    let text = "";
    const type = await new Promise((resolve) =>
      get(`http://127.0.0.1:${(server!.address() as AddressInfo).port}/`, (answer) => {
        answer.on("data", (piece) => (text += String(piece)));
        resolve(answer.headers["content-type"]);
      }),
    );
    expect(type).toBe("application/x-ndjson");
    // Before anything has ended.
    await vi.waitFor(() => expect(text).toContain("data: one"));
    body.end("data: two\n\n");
    await vi.waitFor(() => expect(text).toContain(`"end"`));
    const lines = text.trim().split("\n").map((line) => JSON.parse(line) as HttpStreamLine);
    expect(lines.map((line) => line.type)).toEqual(["head", "text", "text", "end"]);
    expect(lines.at(-1)).toMatchObject({ end: { reason: "server" } });
  });
});
