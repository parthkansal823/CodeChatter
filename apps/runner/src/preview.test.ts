import { createServer, get, type RequestListener, type Server } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";

import { proxyPreviewHttp, requestUrl } from "./preview.js";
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
    return listen((req, res) => void proxyPreviewHttp(session, port, req.url!, req, res));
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
