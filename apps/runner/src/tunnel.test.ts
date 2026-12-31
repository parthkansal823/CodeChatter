import type { TunnelOp } from "@codechatter/contracts";
import { describe, expect, it } from "vitest";

import type { AgentChannel } from "./agent-channel.js";
import { TunnelHub } from "./tunnel.js";

const MB = 1024 * 1024;

/** A tunnel to a server in the sandbox that takes the connection, and what the agent was told. */
async function tunnel() {
  const told: TunnelOp[] = [];
  const agent = { alive: true, send: (op: TunnelOp) => told.push(op) } as unknown as AgentChannel;
  const hub = new TunnelHub(() => agent);
  const opening = hub.open(3000);
  const { conn } = told[0]!;
  hub.handle({ ev: "tcp_connected", conn });
  const stream = await opening;
  const send = (size: number) => hub.handle({ ev: "tcp_data", conn, b64: Buffer.alloc(size, "y").toString("base64") });
  const ops = () => told.map((op) => op.op);
  return { hub, stream, conn, send, ops };
}

describe("an answer from a server in the sandbox", () => {
  it("waits there while whoever asked isn't taking it, and comes on when they do", async () => {
    const { stream, send, ops } = await tunnel();
    for (let i = 0; i < 40; i++) send(MB / 16);
    expect(ops()).toEqual(["tcp_open", "tcp_pause"]);
    let read = 0;
    stream.on("data", (chunk: Buffer) => (read += chunk.length));
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));
    expect(read).toBe(2.5 * MB);
    expect(ops()).toEqual(["tcp_open", "tcp_pause", "tcp_resume"]);
  });

  it("ends when it comes all the same: a sandbox from before can't be asked to wait", async () => {
    const { stream, send, ops } = await tunnel();
    let problem: Error | null = null;
    stream.on("error", (error) => (problem = error));
    for (let i = 0; i < 200; i++) send(MB);
    await new Promise((resolve) => setImmediate(resolve));
    expect(stream.destroyed).toBe(true);
    expect(problem).toBeInstanceOf(Error);
    expect(stream.readableLength).toBeLessThan(70 * MB);
    expect(ops().filter((op) => op === "tcp_close")).toHaveLength(2);
  });

  it("is read to its end by whoever is slow, once the server has closed", async () => {
    const { hub, conn, stream, send } = await tunnel();
    for (let i = 0; i < 12; i++) send(MB / 16);
    hub.handle({ ev: "tcp_closed", conn });
    await new Promise((resolve) => setTimeout(resolve, 20));
    let read = 0;
    let ended = false;
    stream.on("end", () => (ended = true));
    stream.on("data", (chunk: Buffer) => (read += chunk.length));
    await new Promise((resolve) => stream.once("close", resolve));
    expect(read).toBe(0.75 * MB);
    expect(ended).toBe(true);
  });

  it("isn't held up when it's read as it comes", async () => {
    const { stream, send, ops } = await tunnel();
    let read = 0;
    stream.on("data", (chunk: Buffer) => (read += chunk.length));
    for (let i = 0; i < 40; i++) {
      send(MB / 4);
      await new Promise((resolve) => setImmediate(resolve));
    }
    expect(read).toBe(10 * MB);
    expect(ops()).toEqual(["tcp_open"]);
  });
});

describe("what's uploaded to a server in the sandbox", () => {
  it("goes no faster than the sandbox takes it", async () => {
    let sent: Array<() => void> = [];
    let conn = 0;
    const agent = { alive: true, send: (op: TunnelOp, done?: () => void) => void (op.op === "tcp_open" ? (conn = op.conn) : done && sent.push(done)) } as unknown as AgentChannel;
    const hub = new TunnelHub(() => agent);
    const opening = hub.open(3000);
    hub.handle({ ev: "tcp_connected", conn });
    const stream = await opening;
    let given = 0;
    while (given < 100 && stream.write(Buffer.alloc(MB / 16))) given += 1;
    expect(given).toBeLessThan(4);
    expect(sent).toHaveLength(1);
    const drained = new Promise((resolve) => stream.once("drain", resolve));
    while (stream.writableLength > 0) {
      const [done] = sent;
      sent = sent.slice(1);
      done!();
      await new Promise((resolve) => setImmediate(resolve));
    }
    await drained;
  });
});
