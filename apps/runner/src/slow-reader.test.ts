import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { Duplex, Writable } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket, { WebSocketServer } from "ws";

import type { RoomSession } from "./room-session.js";
import { sendInput, sendOrLetGo } from "./slow-reader.js";
import { openTerminal } from "./terminal.js";

const MB = 1024 * 1024;
const servers: WebSocketServer[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) {
    for (const client of server.clients) client.terminate();
    server.close();
  }
});

/** Someone's connection, from both ends. */
async function connection() {
  const server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  servers.push(server);
  await once(server, "listening");
  const browser = new WebSocket(`ws://127.0.0.1:${(server.address() as AddressInfo).port}`);
  const [ours] = (await once(server, "connection")) as [WebSocket];
  await once(browser, "open");
  return { browser, ours };
}

/** A program that prints up to `most`, as fast as it's read. */
function program(most: number) {
  let printed = 0;
  const stream = new Duplex({
    read() {
      setImmediate(() => {
        if (printed >= most) return;
        printed += 64 * 1024;
        this.push(Buffer.alloc(64 * 1024, "y"));
      });
    },
    write: (_chunk, _encoding, done) => done(),
  });
  return { stream, printed: () => printed };
}

describe("a terminal nobody is reading", () => {
  it("has its program wait, and gives them all of it once they read on", async () => {
    const { browser, ours } = await connection();
    let read = 0;
    browser.on("message", (data: Buffer, binary) => (read += binary ? data.length : 0));
    browser.pause();
    const { stream, printed } = program(60 * MB);
    const session = { ready: async () => {}, touch: () => {}, terminals: 0, sandbox: { full: null, exec: async () => ({ stream, resize: async () => {}, demux: () => {} }) } } as unknown as RoomSession;
    await openTerminal(ours, session, { name: "t", cols: 80, rows: 24 });
    await new Promise((resolve) => setTimeout(resolve, 1200));
    // Some is on its way in the network itself.
    expect(printed()).toBeLessThan(20 * MB);
    expect(ours.bufferedAmount).toBeLessThan(2 * MB);
    browser.resume();
    for (let i = 0; i < 200 && read < 60 * MB; i++) await new Promise((resolve) => setTimeout(resolve, 50));
    expect(read).toBe(60 * MB);
  }, 20_000);
});

describe("what several people get", () => {
  it("doesn't pile up for the one who isn't reading, and they're let go", async () => {
    const { browser, ours } = await connection();
    browser.pause();
    let most = 0;
    for (let i = 0; i < 100 && ours.readyState === WebSocket.OPEN; i++) {
      sendOrLetGo(ours, "y".repeat(MB));
      most = Math.max(most, ours.bufferedAmount);
      await new Promise((resolve) => setImmediate(resolve));
    }
    expect(ours.readyState).not.toBe(WebSocket.OPEN);
    expect(most).toBeLessThan(40 * MB);
  });
});

describe("a program that isn't reading what it's sent", () => {
  /** A program that reads once it's told to. */
  function stubborn() {
    let read = 0;
    const waiting: Array<() => void> = [];
    let reading = false;
    const stdin = new Writable({ write: (chunk: Buffer, _encoding, done) => ((read += chunk.length), reading ? done() : void waiting.push(done)) });
    const start = () => ((reading = true), waiting.splice(0).forEach((done) => done()));
    return { stdin, start, read: () => read };
  }

  it("has whoever types wait, and gets all of it once it reads", async () => {
    const { browser, ours } = await connection();
    const { stdin, start, read } = stubborn();
    ours.on("message", (data) => sendInput(ours, stdin, data.toString()));
    for (let i = 0; i < 480; i++) browser.send("y".repeat(64 * 1024));
    for (let i = 0; i < 100 && !ours.isPaused; i++) await new Promise((resolve) => setTimeout(resolve, 10));
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(ours.isPaused).toBe(true);
    expect(stdin.writableLength).toBeLessThan(3 * MB);
    start();
    for (let i = 0; i < 200 && read() < 30 * MB; i++) await new Promise((resolve) => setTimeout(resolve, 20));
    expect(read()).toBe(30 * MB);
  });

  it("lets them go when it never does", async () => {
    const { browser, ours } = await connection();
    const { stdin } = stubborn();
    ours.on("message", (data) => sendInput(ours, stdin, data.toString(), 100));
    const gone = once(ours, "close");
    for (let i = 0; i < 40; i++) browser.send("y".repeat(64 * 1024));
    await gone;
    expect(ours.readyState).toBe(WebSocket.CLOSED);
  });
});
