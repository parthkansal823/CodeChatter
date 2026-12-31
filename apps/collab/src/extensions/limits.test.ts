import assert from "node:assert/strict";
import { test } from "node:test";

import { HocuspocusProvider, HocuspocusProviderWebsocket } from "@hocuspocus/provider";
import { Server } from "@hocuspocus/server";
import net from "node:net";

import { LARGEST_MESSAGE, limitsExtension } from "./limits.js";

/** What's used of ws here, whose types this package doesn't have. The browser's own WebSocket can't be told to stop reading. */
type Script = { send: (data: Buffer) => void; pause: () => void; resume: () => void; terminate: () => void; on: (event: string, listener: () => void) => void; once: (event: string, listener: () => void) => void };
const { default: ScriptSocket } = (await import("ws" as string)) as { default: new (url: string) => Script };

const MB = 1024 * 1024;
const NAME = "room:ABC234:files";
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (is: () => boolean, ms = 5000) => {
  for (const stop = Date.now() + ms; Date.now() < stop && !is(); ) await sleep(20);
  return is();
};

/** A server whose one document holds `size` bytes. The token is who's asking; "" is nobody. */
async function serve(size: number, limits: Parameters<typeof limitsExtension>[0] = {}) {
  const server = new Server({
    port: 0,
    quiet: true,
    stopOnSignals: false,
    websocketOptions: { maxPayload: LARGEST_MESSAGE },
    extensions: [
      {
        async onAuthenticate({ token }) {
          if (!token) throw new Error("not signed in");
          return { userId: token === "runner" ? null : token, sessionId: null, roomId: "ABC234", askedAt: Date.now() };
        },
        async onLoadDocument({ document }) {
          document.getText("t").insert(0, "x".repeat(size));
        },
      },
      limitsExtension(limits),
    ],
  });
  await server.listen();
  const url = `ws://127.0.0.1:${server.address.port}`;
  const sockets: Array<{ destroy: () => void }> = [];
  return {
    server,
    url,
    /** Someone with the room open in a browser. */
    async open(who: string) {
      const state = { closed: 0 };
      const socket = new HocuspocusProviderWebsocket({ url, maxAttempts: 1, onClose: () => (state.closed += 1) });
      const provider = new HocuspocusProvider({ websocketProvider: socket, name: NAME, token: who });
      sockets.push(provider, socket);
      const synced = new Promise<void>((resolve) => provider.on("synced", () => resolve()));
      provider.attach();
      await synced;
      return { provider, state, text: provider.document.getText("t") };
    },
    /** A script of someone's own, which says what it likes. */
    async script(who: string) {
      const ws = new ScriptSocket(url);
      const state = { closed: false };
      ws.on("error", () => {});
      ws.on("close", () => (state.closed = true));
      await new Promise<void>((resolve) => ws.once("open", resolve));
      ws.send(message(2, [0, ...text(who)]));
      await new Promise<void>((resolve) => ws.once("message", resolve));
      sockets.push({ destroy: () => ws.terminate() });
      return { ws, state };
    },
    async stop() {
      for (const socket of sockets) socket.destroy();
      await server.destroy();
    },
  };
}
const size = (length: number): number[] => (length < 128 ? [length] : [(length % 128) + 128, ...size(Math.floor(length / 128))]);
const text = (value: string) => [...size(value.length), ...Buffer.from(value)];
const message = (type: number, rest: number[]) => Buffer.from([...text(NAME), type, ...rest]);
/** "What do you have that I don't?", from someone who has nothing: 25 bytes. */
const everything = message(0, [0, 1, 0]);
const waitingFor = (server: Server) => [...server.hocuspocus.documents.values()].flatMap((document) => [...document.connections.keys()]).map((one) => (one.webSocket as unknown as { bufferedAmount: number }).bufferedAmount);

test("someone who asks for the document over and over and doesn't read it is disconnected before it fills the server", async () => {
  const { server, script, open, stop } = await serve(4 * MB, { waiting: 20 * MB });
  try {
    const ana = await open("ana");
    const { ws, state } = await script("mallory");
    ws.pause();
    let most = 0;
    const watch = setInterval(() => (most = Math.max(most, ...waitingFor(server))), 1);
    for (let i = 0; i < 60; i += 1) ws.send(everything);
    await sleep(1500);
    clearInterval(watch);
    assert.ok(most < 40 * MB, `${Math.round(most / MB)} MB waited`);
    ws.resume();
    assert.ok(await until(() => state.closed), "they're disconnected");
    ana.text.insert(0, "still here");
    assert.ok(await until(() => server.hocuspocus.documents.get(NAME)!.getText("t").toString().startsWith("still here")));
    assert.equal(ana.state.closed, 0);
  } finally {
    await stop();
  }
});

test("and so is someone who only looks on and never reads what others send", async () => {
  const { server, script, open, stop } = await serve(10, { waiting: 5 * MB });
  try {
    const ana = await open("ana");
    const { ws, state } = await script("mallory");
    ws.send(everything);
    ws.pause();
    for (let i = 0; i < 30; i += 1) {
      ana.provider.setAwarenessField("cursor", "y".repeat(MB) + i);
      await sleep(40);
    }
    assert.ok(Math.max(...waitingFor(server)) < 12 * MB, `${waitingFor(server)}`);
    ws.resume();
    assert.ok(await until(() => state.closed));
    assert.equal(ana.state.closed, 0);
  } finally {
    await stop();
  }
});

test("someone who takes too much of the server's time is disconnected, and others are answered meanwhile", async () => {
  const { server, script, open, stop } = await serve(6 * MB, { spentMs: 300, waiting: 2000 * MB });
  try {
    const ana = await open("ana");
    const { ws, state } = await script("mallory");
    ws.on("message", () => {});
    for (let i = 0; i < 100; i += 1) ws.send(everything);
    ana.text.insert(0, "meanwhile");
    assert.ok(await until(() => server.hocuspocus.documents.get(NAME)!.getText("t").toString().startsWith("meanwhile"), 1500), "Ana's edit waits its turn, and no longer");
    assert.ok(await until(() => state.closed));
    assert.equal(ana.state.closed, 0);
  } finally {
    await stop();
  }
});

test("a service may take what it needs", async () => {
  const { script, stop } = await serve(2 * MB, { spentMs: 1, waiting: MB });
  try {
    const { ws, state } = await script("runner");
    let answers = 0;
    ws.on("message", () => (answers += 1));
    for (let i = 0; i < 20; i += 1) ws.send(everything);
    assert.ok(await until(() => answers >= 20), `${answers}`);
    assert.equal(state.closed, false);
  } finally {
    await stop();
  }
});

test("what a stranger sends is only read up to what saying who they are takes", async () => {
  const { server, url, open, stop } = await serve(10);
  const port = Number(new URL(url).port);
  try {
    const socket = net.connect(port, "127.0.0.1");
    let closed = false;
    socket.on("close", () => (closed = true));
    socket.on("error", () => {});
    socket.write("GET / HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n");
    await new Promise((resolve) => socket.once("data", resolve));
    // A message said to be 50 MB, of which 49 come: it's held until the last one does.
    const head = Buffer.alloc(14);
    head[0] = 0x82;
    head[1] = 0x80 | 127;
    head.writeBigUInt64BE(BigInt(50 * MB), 2);
    socket.write(head);
    for (let i = 0; i < 49 && !closed; i += 1) {
      socket.write(Buffer.alloc(MB));
      await sleep(30);
    }
    assert.ok(await until(() => closed, 1500), "the connection is ended");
    // Someone who has said who they are may send that much.
    const { provider, state } = await open("ana");
    provider.document.getText("t").insert(0, "z".repeat(5 * MB));
    assert.ok(await until(() => server.hocuspocus.documents.get(NAME)!.getText("t").length > 5 * MB));
    await sleep(700);
    assert.equal(state.closed, 0);
  } finally {
    await stop();
  }
});
