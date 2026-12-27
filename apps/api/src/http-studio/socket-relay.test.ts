import type { SocketServerMessage } from "@codechatter/contracts";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo, Socket } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import WebSocket, { WebSocketServer } from "ws";

import { relaySocket, type SocketDeps } from "./socket-relay.js";
import { pinnedLookup, TransportError } from "./transport.js";

const servers: Server[] = [];
const sockets = new Set<Socket>();
async function listen(server: Server): Promise<number> {
  servers.push(server);
  server.on("connection", (socket) => sockets.add(socket));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return (server.address() as AddressInfo).port;
}
afterEach(async () => {
  // An upgraded connection isn't the HTTP server's to close any more.
  for (const socket of sockets) socket.destroy();
  sockets.clear();
  for (const server of servers.splice(0)) await new Promise((resolve) => server.close(resolve));
});

/** The server a person is trying: `use` is what it does with each connection. */
async function upstream(use: (socket: WebSocket, req: IncomingMessage) => void, options: ConstructorParameters<typeof WebSocketServer>[0] = {}) {
  const server = createServer((_req, res) => void res.writeHead(200, { "content-type": "text/html" }).end("a page"));
  const wss = new WebSocketServer({ server, ...options });
  wss.on("connection", use);
  return { port: await listen(server), wss };
}

const limits = { ms: 5000, messageBytes: 1000, socketBytes: 5000, socketMessages: 20, openingMs: 1000 };

/** The API's side, and a browser connected to it that keeps what it hears. */
async function browser(port: number, patch: Partial<SocketDeps> = {}) {
  let relay: ReturnType<typeof relaySocket> | undefined;
  const release = vi.fn();
  const server = createServer();
  new WebSocketServer({ server }).on("connection", (client) => {
    relay = relaySocket(client, {
      limits,
      admit: () => Promise.resolve(release),
      prepare: (input) => Promise.resolve({ url: new URL(input.url), target: "internet", options: { headers: Object.fromEntries(input.headers.map((h) => [h.name, h.value])), lookup: pinnedLookup("127.0.0.1", 4) } }),
      ...patch,
    });
  });
  const socket = new WebSocket(`ws://127.0.0.1:${await listen(server)}`);
  const heard: SocketServerMessage[] = [];
  let closed: { code: number; reason: string } | null = null;
  socket.on("message", (data) => heard.push(JSON.parse(String(data)) as SocketServerMessage));
  socket.on("close", (code, reason) => (closed = { code, reason: String(reason) }));
  await new Promise((resolve) => socket.once("open", resolve));
  const say = (message: unknown) => socket.send(typeof message === "string" ? message : JSON.stringify(message));
  const connect = (more: object = {}) => say({ type: "connect", url: `ws://api.example.test:${port}/feed?x=1`, headers: [], protocols: [], ...more });
  return { socket, heard, say, connect, release, end: () => relay!.end("access", 4205, "gone"), closed: () => closed, until: (type: SocketServerMessage["type"]) => vi.waitFor(() => expect(heard.at(-1)?.type).toBe(type)) };
}

describe("relaySocket", () => {
  it("connects with the headers and subprotocols asked for, and passes messages both ways", async () => {
    let asked: IncomingMessage | undefined;
    const { port } = await upstream(
      (socket, req) => {
        asked = req;
        socket.on("message", (data, binary) => socket.send(binary ? data : `echo ${String(data)}`));
        socket.send(Buffer.from([1, 2, 255]));
      },
      { handleProtocols: () => "chat.v2" },
    );
    const me = await browser(port);
    me.connect({ headers: [{ name: "X-Key", value: "k1" }], protocols: ["chat.v1", "chat.v2"] });
    await vi.waitFor(() => expect(me.heard).toHaveLength(2));
    expect(me.heard[0]).toMatchObject({ type: "open", target: "internet", protocol: "chat.v2" });
    expect(me.heard[1]).toEqual({ type: "message", binary: true, size: 3, data: "AQL/" });
    expect(asked).toMatchObject({ url: "/feed?x=1", headers: { "x-key": "k1", host: `api.example.test:${port}`, "sec-websocket-protocol": "chat.v1,chat.v2" } });
    // Nothing offered for compression, which could turn a small message into a huge one.
    expect(asked!.headers["sec-websocket-extensions"]).toBeUndefined();
    me.say({ type: "send", text: "héllo" });
    await vi.waitFor(() => expect(me.heard.at(-1)).toEqual({ type: "message", binary: false, size: 11, data: "echo héllo" }));
    expect(me.release).not.toHaveBeenCalled();
  });

  it("says why the server closed it, and gives the place back once", async () => {
    const { port } = await upstream((socket) => socket.close(4001, "token expired"));
    const me = await browser(port);
    me.connect();
    await me.until("closed");
    expect(me.heard.at(-1)).toEqual({ type: "closed", by: "server", code: 4001, reason: "token expired" });
    await vi.waitFor(() => expect(me.closed()?.code).toBe(1000));
    expect(me.release).toHaveBeenCalledTimes(1);
  });

  it("closes the server's side when the person closes theirs, leaves, or may no longer stay", async () => {
    const codes: number[] = [];
    const { port, wss } = await upstream((socket) => socket.on("close", (code) => codes.push(code)));
    const one = await browser(port);
    one.connect();
    await one.until("open");
    one.say({ type: "close" });
    await one.until("closed");
    expect(one.heard.at(-1)).toMatchObject({ by: "you" });

    const two = await browser(port);
    two.connect();
    await two.until("open");
    two.socket.terminate();
    await vi.waitFor(() => expect(two.release).toHaveBeenCalledTimes(1));

    const three = await browser(port);
    three.connect();
    await three.until("open");
    three.end();
    await vi.waitFor(() => expect(three.closed()).toEqual({ code: 4205, reason: "gone" }));
    expect(three.heard.at(-1)).toMatchObject({ type: "closed", by: "access" });
    await vi.waitFor(() => expect(wss.clients.size).toBe(0));
    expect(codes).toEqual([1000, 1000, 1000]);
  });

  it("ends at the size of a message, of all of them, at their number and at the time", async () => {
    const { port } = await upstream((socket, req) => {
      const [, many, size] = /\/(\d+)x(\d+)/.exec(req.url!) ?? [];
      for (let i = 0; i < Number(many ?? 0); i++) socket.send("x".repeat(Number(size)));
    });
    for (const [path, passed] of [["1x1001", 0], ["10x900", 5], ["30x1", 20]] as const) {
      const me = await browser(port);
      me.connect({ url: `ws://127.0.0.1:${port}/${path}` });
      await me.until("closed");
      expect(me.heard.at(-1)).toMatchObject({ by: "size" });
      expect(me.heard.filter((message) => message.type === "message")).toHaveLength(passed);
    }
    const sending = await browser(port);
    sending.connect();
    await sending.until("open");
    sending.say({ type: "send", text: "é".repeat(501) });
    await sending.until("closed");
    expect(sending.heard.at(-1)).toMatchObject({ by: "size" });

    const long = await browser(port, { limits: { ...limits, ms: 50 } });
    long.connect();
    await long.until("closed");
    expect(long.heard.at(-1)).toMatchObject({ by: "time" });
  });

  it("explains what isn't a WebSocket, what never answers, and what refuses", async () => {
    const page = await listen(createServer((_req, res) => void res.end()).on("upgrade", (_req, socket) => socket.end("HTTP/1.1 302 Found\r\nLocation: http://169.254.169.254/\r\nConnection: close\r\n\r\n")));
    const moved = await browser(page);
    moved.connect();
    await moved.until("failed");
    expect(moved.heard).toEqual([{ type: "failed", code: "network", message: "The server answered 302 Found instead of opening a WebSocket. It points to http://169.254.169.254/, and redirects aren't followed." }]);
    expect(moved.release).toHaveBeenCalledTimes(1);

    const silent = await listen(createServer().on("upgrade", () => {}));
    const waiting = await browser(silent, { limits: { ...limits, openingMs: 80 } });
    waiting.connect();
    await waiting.until("failed");
    expect(waiting.heard.at(-1)).toMatchObject({ code: "timeout" });

    const { port } = await upstream(() => {}, { handleProtocols: () => false });
    const unpicked = await browser(port);
    unpicked.connect({ protocols: ["graphql-ws"] });
    await unpicked.until("failed");
    expect(unpicked.heard.at(-1)).toMatchObject({ code: "network", message: "The server didn't pick any of the subprotocols you asked for (graphql-ws)." });
  });

  it("keeps the runner's address to itself when the sandbox isn't there", async () => {
    const away = await listen(createServer());
    servers.pop()!.close();
    const me = await browser(0, { prepare: () => Promise.resolve({ url: new URL(`ws://127.0.0.1:${away}/rooms/ABCDEF/preview/3000/`), options: {}, target: "sandbox", port: 3000 }) });
    me.connect();
    await me.until("failed");
    expect(me.heard.at(-1)).toMatchObject({ code: "sandbox_unavailable" });
    expect(JSON.stringify(me.heard)).not.toContain("127.0.0.1");

    const runner = await listen(createServer().on("upgrade", (_req, socket) => socket.end("HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n")));
    const quiet = await browser(0, { prepare: () => Promise.resolve({ url: new URL(`ws://127.0.0.1:${runner}/`), options: {}, target: "sandbox", port: 3000 }) });
    quiet.connect();
    await quiet.until("failed");
    expect(quiet.heard.at(-1)).toMatchObject({ code: "sandbox_not_listening" });
  });

  it("refuses what isn't a connection, a second one, and one that isn't let in", async () => {
    const { port, wss } = await upstream(() => {});
    const odd = await browser(port);
    odd.say("not json");
    await odd.until("failed");

    const early = await browser(port);
    early.say({ type: "send", text: "before connecting" });
    early.connect();
    await early.until("open");
    early.connect();
    await vi.waitFor(() => expect(early.closed()?.code).toBe(1008));

    const prepare = vi.fn();
    const full = await browser(port, { prepare, admit: () => Promise.reject(new TransportError("too_many_open", "Five already.")) });
    full.connect();
    await full.until("failed");
    expect(full.heard.at(-1)).toEqual({ type: "failed", code: "too_many_open", message: "Five already." });
    expect(prepare).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(wss.clients.size).toBe(0));
  });
});
