import { createServer, get, type RequestListener, type Server } from "node:http";
import { connect, createServer as createTcpServer, type AddressInfo, type Server as TcpServer } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";

import { THEIR_AUTHORIZATION } from "@codechatter/auth/service-token";

import { proxyPreviewHttp, proxyPreviewUpgrade, requestUrl } from "./preview.js";
import type { PortKind } from "./preview-ports.js";
import type { RoomSession } from "./room-session.js";

describe("proxyPreviewHttp, with an answer that doesn't end", () => {
  const servers: Server[] = [];
  const listen = async (listener: RequestListener) => {
    const server = createServer(listener);
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    return (server.address() as AddressInfo).port;
  };
  afterEach(() => servers.splice(0).forEach((server) => (server.closeAllConnections(), server.close())));

  /** A dev server, and the runner in front of it with plain connections for tunnels. */
  async function through(dev: RequestListener) {
    const port = await listen(dev);
    const session = { ready: () => Promise.resolve(), touch: () => {}, tunnels: { open: () => Promise.resolve(connect(port, "127.0.0.1")) } } as unknown as RoomSession;
    return listen((req, res) => void proxyPreviewHttp(session, { port, mayRun: true }, req.url!, req, res));
  }

  it("lets the dev server go when the person does, answered or not", async () => {
    const left: string[] = [];
    const port = await through((req, res) => {
      res.on("close", () => left.push(req.url!));
      if (req.url === "/events") res.writeHead(200, { "content-type": "text/event-stream" }).write("data: 1\n\n");
      // Only once it's here: hung up on sooner, the dev server never hears of it.
      else waiting.destroy();
    });
    const reading = get(`http://127.0.0.1:${port}/events`, (answer) => answer.once("data", () => reading.destroy()));
    const waiting = get(`http://127.0.0.1:${port}/silent`);
    for (const request of [reading, waiting]) request.on("error", () => {});
    await vi.waitFor(() => expect(left.sort()).toEqual(["/events", "/silent"]), { timeout: 4_000 });
  });

  it("ends the person's when the dev server stops in the middle", async () => {
    const port = await through((_req, res) => {
      res.writeHead(200, { "content-type": "text/event-stream" }).write("data: 1\n\n");
      setTimeout(() => res.destroy(), 50);
    });
    const ended = await new Promise((resolve) => get(`http://127.0.0.1:${port}/`, (answer) => answer.resume().on("error", () => resolve("broken")).on("end", () => resolve("whole"))));
    expect(ended).toBe("broken");
  });
});

describe("proxyPreviewHttp, with an answer Node wouldn't send", () => {
  const servers: Array<Server | TcpServer> = [];
  const portOf = async (server: Server | TcpServer) => {
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    return (server.address() as AddressInfo).port;
  };
  afterEach(() => servers.splice(0).forEach((server) => server.close()));

  /** What someone gets when the program on that port says exactly this. */
  async function answerTo(raw: string): Promise<{ status: number | undefined; body: string }> {
    const dev = await portOf(createTcpServer((socket) => void socket.on("error", () => {}).once("data", () => socket.end(raw))));
    const session = { ready: () => Promise.resolve(), touch: () => {}, tunnels: { open: () => Promise.resolve(connect(dev, "127.0.0.1")) } } as unknown as RoomSession;
    const port = await portOf(createServer((req, res) => void proxyPreviewHttp(session, { port: dev, mayRun: true }, req.url!, req, res)));
    return new Promise((resolve, reject) => {
      const asked = get({ port, host: "127.0.0.1", agent: false, timeout: 3_000 }, (answer) => {
        let body = "";
        answer.setEncoding("utf8").on("data", (chunk: string) => (body += chunk)).on("end", () => resolve({ status: answer.statusCode, body }));
      });
      asked.on("timeout", () => asked.destroy(new Error("no answer"))).on("error", reject);
    });
  }

  it("says so for a status that isn't one, rather than ending the runner for every room", async () => {
    const { status, body } = await answerTo("HTTP/1.1 099 Odd\r\nContent-Length: 2\r\n\r\nok");
    expect(status).toBe(502);
    expect(body).toContain("isn't one a browser can be given");
  });

  it("passes on an answer that names trailers and has none", async () => {
    expect(await answerTo("HTTP/1.1 200 OK\r\nTrailer: X-Sum\r\nContent-Length: 2\r\n\r\nok")).toEqual({ status: 200, body: "ok" });
    expect((await answerTo("HTTP/1.1 204 No Content\r\nTrailer: X-Sum\r\n\r\n")).status).toBe(204);
  });
});

describe("a port that isn't a page", () => {
  const servers: Server[] = [];
  const listen = async (server: Server) => {
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    return (server.address() as AddressInfo).port;
  };
  afterEach(() => servers.splice(0).forEach((server) => (server.closeAllConnections(), server.close())));

  /** What someone gets from a port of this kind: a page, and a WebSocket. */
  async function opening(mayRun: boolean, kind: () => Promise<PortKind>) {
    const dev = createServer((_req, res) => res.end("inside"));
    dev.on("upgrade", (_req, socket) => socket.end("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n"));
    const port = await listen(dev);
    const session = { roomId: "TEAM22", ready: () => Promise.resolve(), touch: () => {}, previewPorts: { kind }, tunnels: { open: () => Promise.resolve(connect(port, "127.0.0.1")) } } as unknown as RoomSession;
    const runner = createServer((req, res) => void proxyPreviewHttp(session, { port, mayRun }, req.url!, req, res));
    runner.on("upgrade", (req, socket, head) => void proxyPreviewUpgrade(session, { port, mayRun }, req.url!, req, socket, head));
    const door = await listen(runner);
    const ask = (headers: Record<string, string>) =>
      new Promise<number | undefined>((resolve, reject) => {
        const asked = get({ port: door, host: "127.0.0.1", agent: false, timeout: 3_000, headers }, (answer) => (answer.resume(), resolve(answer.statusCode)));
        asked.on("upgrade", (answer, socket) => (socket.destroy(), resolve(answer.statusCode))).on("timeout", () => asked.destroy(new Error("no answer"))).on("error", reject);
      });
    return [await ask({}), await ask({ connection: "Upgrade", upgrade: "websocket" })];
  }

  it("is shown to nobody who can't run code in the room", async () => {
    expect(await opening(false, () => Promise.resolve("ours"))).toEqual([403, 403]);
    expect(await opening(false, () => Promise.resolve("debugger"))).toEqual([403, 403]);
    expect(await opening(false, () => Promise.resolve("busy"))).toEqual([503, 503]);
    expect(await opening(false, () => Promise.reject(new Error("no processes left")))).toEqual([503, 503]);
  });

  it("is shown to people who can, without looking, and a page is everyone's", async () => {
    const kind = vi.fn(() => Promise.resolve<PortKind>("ours"));
    expect(await opening(true, kind)).toEqual([200, 101]);
    expect(kind).not.toHaveBeenCalled();
    expect(await opening(false, () => Promise.resolve("page"))).toEqual([200, 101]);
  });
});

describe("someone's own Authorization header", () => {
  it("reaches the server in the sandbox, and the API's doesn't", async () => {
    const got: Array<Record<string, unknown>> = [];
    const heard = (req: { headers: Record<string, unknown> }) => got.push({ authorization: req.headers.authorization, ours: req.headers[THEIR_AUTHORIZATION] });
    const dev = createServer((req, res) => (heard(req), res.end("ok"))).on("upgrade", (req, socket) => (heard(req), socket.end("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n")));
    const listen = async (server: Server) => (await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve)), (server.address() as AddressInfo).port);
    const port = await listen(dev);
    const session = { ready: () => Promise.resolve(), touch: () => {}, tunnels: { open: () => Promise.resolve(connect(port, "127.0.0.1")) } } as unknown as RoomSession;
    const runner = createServer((req, res) => void proxyPreviewHttp(session, { port, mayRun: true }, req.url!, req, res));
    runner.on("upgrade", (req, socket, head) => void proxyPreviewUpgrade(session, { port, mayRun: true }, req.url!, req, socket, head));
    const front = await listen(runner);
    const ask = (headers: Record<string, string>) =>
      new Promise<void>((resolve) => {
        const asked = get({ port: front, host: "127.0.0.1", headers: { authorization: "Bearer svc.ours", ...headers } }, (answer) => answer.resume().on("end", resolve));
        asked.on("upgrade", (_answer, socket) => (socket.destroy(), resolve()));
      });
    const socket = { connection: "Upgrade", upgrade: "websocket" };
    for (const extra of [{}, socket]) {
      await ask(extra);
      await ask({ ...extra, [THEIR_AUTHORIZATION]: "Bearer mine" });
    }
    const nobody = { authorization: undefined, ours: undefined }, mine = { authorization: "Bearer mine", ours: undefined };
    expect(got).toEqual([nobody, mine, nobody, mine]);
    for (const server of [dev, runner]) (server.closeAllConnections(), server.close());
  });
});

describe("requestUrl", () => {
  it.each(["/rooms/TEAM22/preview/3000/", "/rooms/TEAM22/preview/3000", "/rooms/TEAM22/preview/3000/a/../b?x=/../..", "/rooms/TEAM22/runs", "/healthz"])("reads %s", (raw) => {
    expect(requestUrl(raw)?.pathname).toBe(new URL(raw, "http://runner").pathname);
  });

  it.each([
    "/rooms/TEAM22/preview/3000/../../terminal?session=dev",
    "/rooms/TEAM22/preview/3000/%2e%2e/%2E%2E/runs",
    "/rooms/TEAM22/preview/3000/..\\..\\runs",
    "/rooms/TEAM22/preview/3000/../../../TEAM22",
    "/rooms/TEAM22/preview/3000/../3001/",
    "/rooms/TEAM22/preview/3000/../../../OTHER1/preview/3000/",
  ])("refuses %s", (raw) => {
    expect(requestUrl(raw)).toBeNull();
  });
});
