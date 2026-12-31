import type { AgentEvent } from "@codechatter/contracts";
import { createServer, type AddressInfo, type Server, type Socket } from "node:net";
import { afterEach, describe, expect, it } from "vitest";

import { Tunnels } from "./tunnel.js";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let server: Server | null = null;
const taken: Socket[] = [];
afterEach(() => {
  for (const socket of taken.splice(0)) socket.destroy();
  server?.close();
});

/** A server in the sandbox that sends without end, and a tunnel to it. `out` is the agent's own output, where everything goes. */
async function endless(out: { writableLength: number; once: (event: "drain", listener: () => void) => unknown } = { writableLength: 0, once: () => {} }) {
  const state = { sent: 0, gone: false, connected: false, arrived: 0 };
  server = createServer({ allowHalfOpen: true }, (socket) => {
    taken.push(socket);
    const more = () => {
      while (!socket.destroyed && socket.write(Buffer.alloc(64 * 1024, "y"))) state.sent += 64 * 1024;
    };
    socket.on("drain", more);
    socket.on("error", () => {});
    socket.on("close", () => (state.gone = true));
    socket.resume();
    more();
  });
  await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
  const tunnels = new Tunnels((event: AgentEvent) => {
    if (event.ev === "tcp_connected") state.connected = true;
    if (event.ev === "tcp_data") state.arrived += Buffer.from(event.b64, "base64").length;
  }, out);
  tunnels.handle({ op: "tcp_open", conn: 1, port: (server.address() as AddressInfo).port });
  for (let i = 0; i < 100 && state.arrived === 0; i++) await sleep(10);
  return { tunnels, state };
}

describe("a tunnel to a server that sends without end", () => {
  it("keeps the rest in the sandbox while it's told to, and goes on from there", async () => {
    const { tunnels, state } = await endless();
    tunnels.handle({ op: "tcp_pause", conn: 1 });
    await sleep(50);
    const { arrived } = state;
    await sleep(150);
    expect(state.arrived).toBe(arrived);
    // Only what the system itself holds is on its way.
    expect(state.sent - arrived).toBeLessThan(20 * 1024 * 1024);
    tunnels.handle({ op: "tcp_resume", conn: 1 });
    for (let i = 0; i < 100 && state.arrived === arrived; i++) await sleep(10);
    expect(state.arrived).toBeGreaterThan(arrived);
  });

  it("takes no more in than the agent's output lets out: everything else from the sandbox would wait behind it", async () => {
    let drained = () => {};
    const out = { writableLength: 2 * 1024 * 1024, once: (_event: "drain", listener: () => void) => void (drained = listener) };
    const { tunnels, state } = await endless(out);
    await sleep(100);
    const { arrived } = state;
    expect(arrived).toBeLessThanOrEqual(64 * 1024);
    await sleep(100);
    expect(state.arrived).toBe(arrived);
    // Whoever asked isn't reading either: it still waits when the output is free again.
    tunnels.handle({ op: "tcp_pause", conn: 1 });
    out.writableLength = 0;
    drained();
    await sleep(100);
    expect(state.arrived).toBe(arrived);
    tunnels.handle({ op: "tcp_resume", conn: 1 });
    for (let i = 0; i < 100 && state.arrived === arrived; i++) await sleep(10);
    expect(state.arrived).toBeGreaterThan(arrived);
  });

  it("goes on when there's no more to come from the other end, and stops when nobody is listening", async () => {
    const { tunnels, state } = await endless();
    tunnels.handle({ op: "tcp_pause", conn: 1 });
    tunnels.handle({ op: "tcp_close", conn: 1 });
    const { arrived } = state;
    for (let i = 0; i < 100 && state.arrived === arrived; i++) await sleep(10);
    expect(state.arrived).toBeGreaterThan(arrived);
    expect(state.gone).toBe(false);
    tunnels.handle({ op: "tcp_close", conn: 1 });
    for (let i = 0; i < 100 && !state.gone; i++) await sleep(10);
    expect(state.gone).toBe(true);
  });
});
