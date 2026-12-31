import type { AgentEvent } from "@codechatter/contracts";
import { Duplex } from "node:stream";

import type { AgentChannel } from "./agent-channel.js";

/** What may wait here for whoever asked, before the sandbox is told to keep the rest. */
const HOLD_AT = 1024 * 1024;
/** And when it comes all the same: a sandbox that's been up since before it could be told. */
const MOST = 64 * 1024 * 1024;

/**
 * A TCP connection to a port inside the sandbox, carried over the agent's
 * stdio. It behaves enough like a net.Socket for Node's HTTP client
 * (`createConnection`) and for piping WebSocket upgrades.
 */
export class TunnelStream extends Duplex {
  connected = false;
  /** The sandbox is keeping the rest until this has been read. */
  private held = false;
  private ended = false;

  constructor(
    readonly conn: number,
    private readonly agent: AgentChannel,
    private readonly onGone: () => void,
  ) {
    super();
  }

  override _write(chunk: Buffer, _encoding: BufferEncoding, callback: (error?: Error | null) => void): void {
    // Not faster than the sandbox takes it: a large upload would wait here.
    this.agent.send({ op: "tcp_data", conn: this.conn, b64: chunk.toString("base64") }, callback);
  }

  /** From the server in the sandbox. It can send without end, and whoever asked may not be reading: what waits is in the runner's memory, which is every room's. */
  arrive(chunk: Buffer): void {
    if (this.destroyed || this.push(chunk)) return;
    if (this.readableLength > MOST) this.destroy(new Error("too much was waiting to be read"));
    else if (!this.held && this.readableLength > HOLD_AT) {
      this.held = true;
      this.agent.send({ op: "tcp_pause", conn: this.conn });
    }
  }

  /** The server has closed. What it sent before is still read, however slowly. */
  over(): void {
    this.once("end", () => this.destroy());
    this.push(null);
  }

  override _read(): void {
    if (!this.held) return;
    this.held = false;
    this.agent.send({ op: "tcp_resume", conn: this.conn });
  }

  override _final(callback: (error?: Error | null) => void): void {
    this.ended = true;
    this.agent.send({ op: "tcp_close", conn: this.conn });
    callback();
  }

  override _destroy(error: Error | null, callback: (error?: Error | null) => void): void {
    // Twice in all: the first says there's no more to come from here, the second that nobody is listening.
    if (!this.ended) this.agent.send({ op: "tcp_close", conn: this.conn });
    this.agent.send({ op: "tcp_close", conn: this.conn });
    this.onGone();
    callback(error);
  }

  // net.Socket methods the HTTP client may call; nothing to tune on a tunnel.
  setNoDelay(): this {
    return this;
  }
  setKeepAlive(): this {
    return this;
  }
  setTimeout(): this {
    return this;
  }
  ref(): this {
    return this;
  }
  unref(): this {
    return this;
  }
}

export class TunnelHub {
  private nextConn = 1;
  private readonly streams = new Map<number, { stream: TunnelStream; opened: { resolve: () => void; reject: (e: Error) => void } | null }>();

  constructor(private readonly agent: () => AgentChannel | null) {}

  /** Connect to 127.0.0.1:port inside the sandbox. */
  open(port: number, timeoutMs = 5000): Promise<TunnelStream> {
    const agent = this.agent();
    if (!agent?.alive) return Promise.reject(new Error("the sandbox isn't running"));
    const conn = this.nextConn++;
    const stream = new TunnelStream(conn, agent, () => this.streams.delete(conn));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.streams.delete(conn);
        reject(new Error(`nothing answered on port ${port}`));
      }, timeoutMs);
      this.streams.set(conn, {
        stream,
        opened: {
          resolve: () => (clearTimeout(timer), resolve(stream)),
          reject: (error) => (clearTimeout(timer), reject(error)),
        },
      });
      agent.send({ op: "tcp_open", conn, port });
    });
  }

  /** Tunnel events from the agent. */
  handle(event: Extract<AgentEvent, { ev: "tcp_connected" | "tcp_data" | "tcp_closed" }>): void {
    const entry = this.streams.get(event.conn);
    if (!entry) return;
    if (event.ev === "tcp_connected") {
      entry.stream.connected = true;
      entry.opened?.resolve();
      entry.opened = null;
    } else if (event.ev === "tcp_data") {
      entry.stream.arrive(Buffer.from(event.b64, "base64"));
    } else {
      this.streams.delete(event.conn);
      if (entry.opened) {
        entry.opened.reject(new Error(event.error ?? "connection refused"));
        entry.stream.destroy();
      } else entry.stream.over();
    }
  }

  /** The agent went away (sandbox stopped or reset): every tunnel ends. */
  closeAll(): void {
    for (const [conn, entry] of this.streams) {
      this.streams.delete(conn);
      entry.opened?.reject(new Error("the sandbox restarted"));
      entry.stream.destroy();
    }
  }
}
