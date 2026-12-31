import { readFile } from "node:fs/promises";
import { connect, type Socket } from "node:net";
import type { Writable } from "node:stream";

import type { AgentEvent, TunnelOp } from "@codechatter/contracts";

import { GATEWAY_PORT } from "./gateway.js";
import { RELAY_PORT } from "./relay.js";

/**
 * TCP connections to servers inside the sandbox, carried over the agent's
 * stdio (spike S2: works with the container's network switched off). The
 * runner turns them into HTTP and WebSocket proxies for live preview.
 */
/** What may wait to go out before the servers that send it are held back. Everything from the sandbox takes the same way, and whatever comes next waits behind it. */
const HOLD_AT = 256 * 1024;

export class Tunnels {
  private readonly sockets = new Map<number, Socket>();
  /** Whoever asked isn't reading, says the runner. */
  private readonly held = new Set<number>();
  /** Until what's been said already has gone out. */
  private readonly waiting = new Set<number>();

  constructor(
    private readonly emit: (event: AgentEvent) => void,
    private readonly out: Pick<Writable, "writableLength"> & { once(event: "drain", listener: () => void): unknown } = process.stdout,
  ) {}

  handle(op: TunnelOp): void {
    if (op.op === "tcp_open") {
      // The agent's own doors are for code in the sandbox, not for visitors to a preview.
      if (op.port === RELAY_PORT || op.port === GATEWAY_PORT) {
        this.emit({ ev: "tcp_closed", conn: op.conn, error: "that port isn't a server to preview" });
        return;
      }
      const socket = connect({ host: "127.0.0.1", port: op.port });
      this.sockets.set(op.conn, socket);
      socket.on("connect", () => this.emit({ ev: "tcp_connected", conn: op.conn }));
      socket.on("data", (chunk) => {
        this.emit({ ev: "tcp_data", conn: op.conn, b64: chunk.toString("base64") });
        if (this.out.writableLength > HOLD_AT) this.wait(op.conn, socket);
      });
      socket.on("error", (error) => this.close(op.conn, error.message));
      socket.on("close", () => this.close(op.conn));
    } else if (op.op === "tcp_data") {
      this.sockets.get(op.conn)?.write(Buffer.from(op.b64, "base64"));
    } else if (op.op === "tcp_pause") {
      if (this.sockets.has(op.conn)) this.held.add(op.conn);
      this.sockets.get(op.conn)?.pause();
    } else if (op.op === "tcp_resume") {
      this.goOn(op.conn);
    } else {
      const socket = this.sockets.get(op.conn);
      // Once: there's no more to come from there. Twice: nobody is listening there either.
      if (socket?.writableEnded) socket.destroy();
      else {
        socket?.end();
        this.goOn(op.conn);
      }
    }
  }

  private wait(conn: number, socket: Socket): void {
    socket.pause();
    if (this.waiting.size === 0)
      this.out.once("drain", () => {
        const conns = [...this.waiting];
        this.waiting.clear();
        for (const one of conns) if (!this.held.has(one)) this.sockets.get(one)?.resume();
      });
    this.waiting.add(conn);
  }

  private goOn(conn: number): void {
    this.held.delete(conn);
    if (!this.waiting.has(conn)) this.sockets.get(conn)?.resume();
  }

  private close(conn: number, error?: string): void {
    const socket = this.sockets.get(conn);
    if (!socket) return;
    this.sockets.delete(conn);
    this.held.delete(conn);
    socket.destroy();
    this.emit({ ev: "tcp_closed", conn, ...(error && { error }) });
  }
}

/** Listening TCP ports, from /proc/net/tcp and tcp6 (state 0A = LISTEN). */
export async function listeningPorts(): Promise<number[]> {
  const ports = new Set<number>();
  for (const file of ["/proc/net/tcp", "/proc/net/tcp6"]) {
    const text = await readFile(file, "utf8").catch(() => "");
    for (const line of text.split("\n").slice(1)) {
      const fields = line.trim().split(/\s+/);
      if (fields[3] !== "0A" || !fields[1]) continue;
      const port = Number.parseInt(fields[1].split(":").at(-1) ?? "", 16);
      // The package-install relay and the AI gateway are the agent's own, not servers to preview.
      if (port > 0 && port !== RELAY_PORT && port !== GATEWAY_PORT) ports.add(port);
    }
  }
  return [...ports].sort((a, b) => a - b);
}

/** Report the listening ports whenever they change. */
export function watchPorts(emit: (event: AgentEvent) => void, intervalMs = 1500): void {
  let last = "";
  const tick = async () => {
    const ports = await listeningPorts();
    const key = ports.join(",");
    if (key !== last) {
      last = key;
      emit({ ev: "ports", ports });
    }
  };
  void tick();
  setInterval(() => void tick(), intervalMs);
}
