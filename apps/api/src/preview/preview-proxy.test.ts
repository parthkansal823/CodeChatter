import { signServiceToken, THEIR_AUTHORIZATION } from "@codechatter/auth/service-token";
import { createServer, request, type IncomingHttpHeaders, type Server } from "node:http";
import { createServer as createTcpServer, type AddressInfo, type Server as TcpServer } from "node:net";
import { gunzipSync, gzipSync } from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";

import { comparesWithHost, framedHeaders, PreviewHosts, previewProxy, withBridge } from "./preview-proxy.js";

describe("the bridge in a previewed page", () => {
  const tag = '<script src="/__cc/bridge.js"></script>';
  it.each([
    ["a page with a head", "<html><head><title>x</title></head></html>", `<html><head>${tag}<title>x</title></head></html>`],
    ["a head with attributes, in capitals", '<HEAD data-a="1"><script>go()</script>', `<HEAD data-a="1">${tag}<script>go()</script>`],
    ["no head", '<html lang="en"><body>x', `<html lang="en">${tag}<body>x`],
    ["neither", "<p>x", `${tag}<p>x`],
    ["a header that isn't the head", "<body><header>x</header>", `${tag}<body><header>x</header>`],
  ])("comes before %s's own scripts", (_name, page, expected) => {
    expect(withBridge(page)).toBe(expected);
  });

  it("keeps a page's $ signs as they are", () => {
    expect(withBridge("<head></head>$& $1 $$")).toBe(`<head>${tag}</head>$& $1 $$`);
    expect(withBridge("<html><header>hi</header>")).toBe(`<html>${tag}<header>hi</header>`);
    expect(withBridge("<html><head")).toBe(`<html>${tag}<head`);
  });
});

describe("a page as big as one may be, made of tags that never end", () => {
  it("is answered at once: everyone else waits meanwhile", () => {
    const page = "<head\n".repeat((10 * 1024 * 1024) / 6);
    const started = process.threadCpuUsage().user;
    expect(withBridge(page).endsWith(page)).toBe(true);
    expect((process.threadCpuUsage().user - started) / 1000).toBeLessThan(2_000);
  });
});

describe("who may frame a previewed page", () => {
  const app = "https://code.example.com";
  it("is the app, and nobody else, whatever the page says", () => {
    const out = framedHeaders({ "x-frame-options": "DENY", "content-security-policy": "default-src 'self'; frame-ancestors 'none'; img-src *", "content-type": "text/html" }, app);
    expect(out).toEqual({ "content-type": "text/html", "content-security-policy": `default-src 'self'; img-src *; frame-ancestors ${app}` });
  });

  it("holds for a page that has no policy, or only that rule", () => {
    expect(framedHeaders({}, app)["content-security-policy"]).toBe(`frame-ancestors ${app}`);
    expect(framedHeaders({ "content-security-policy": "FRAME-ANCESTORS *" }, app)["content-security-policy"]).toBe(`frame-ancestors ${app}`);
    expect(framedHeaders({ "content-security-policy-report-only": "frame-ancestors 'none'" }, app)).not.toHaveProperty("content-security-policy-report-only");
  });

  it("leaves the headers it was given alone", () => {
    const given = { "x-frame-options": "DENY" };
    framedHeaders(given, app);
    expect(given).toEqual({ "x-frame-options": "DENY" });
  });
});

describe("a preview, when a program in the room or another room's page means harm", () => {
  const SECRET = "a-secret-only-for-this-test-0123456789";
  const hosts = new PreviewHosts("http://preview.localhost:8080");
  const servers: Array<Server | TcpServer> = [];
  const portOf = async (server: Server | TcpServer) => {
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    return (server.address() as AddressInfo).port;
  };
  afterEach(() => servers.splice(0).forEach((server) => server.close()));

  /** The API's preview in front of a stand-in runner on that port, and someone with TEAM22's port 3000 open. */
  async function preview(runnerPort: number, role: () => string = () => "viewer", live: { stillAllowed?: (role: string) => boolean } = {}) {
    const proxy = previewProxy({
      env: { SERVICE_SECRET: SECRET, RUNNER_URL: `http://127.0.0.1:${runnerPort}`, APP_URL: "http://localhost:8080", NODE_ENV: "test" },
      hosts,
      rooms: { require: () => Promise.resolve({ role: role() }) },
      runner: { headers: (_room: string, _user: unknown, { mayRun }: { mayRun: boolean }) => ({ authorization: mayRun ? "Bearer may run" : "Bearer runner" }) },
      redis: {},
      live: { onChange: () => {}, onSessionEnded: () => {}, watch: (_room: string, _user: string, stillAllowed: (role: string) => boolean) => ((live.stillAllowed = stillAllowed), () => {}) },
      db: { select: () => ({ from: () => ({ where: () => ({ limit: () => Promise.resolve([{ id: "s1" }]) }) }) }) },
    } as unknown as Parameters<typeof previewProxy>[0]);
    const server = createServer((req, res) => {
      const express = Object.assign(res, { status: (code: number) => ((res.statusCode = code), res), type: () => res, send: (body: string) => res.end(body) });
      proxy.http(req as never, express as never, () => res.end("next"));
    });
    proxy.attach(server);
    const port = await portOf(server);
    const cookie = signServiceToken(SECRET, { aud: "preview", sub: "TEAM22:3000", uid: "u1", name: "Asha", sid: "s1" }, 60);
    const ask = (headers: IncomingHttpHeaders = {}, path = "/") =>
      new Promise<{ status: number; headers: IncomingHttpHeaders; body: Buffer }>((resolve, reject) => {
        const asked = request({ port, path, host: "127.0.0.1", agent: false, timeout: 5_000, headers: { host: "p3000-team22.preview.localhost:8080", cookie: `cc_preview=${cookie}`, ...headers } });
        asked.on("timeout", () => asked.destroy(new Error("no answer"))).on("error", reject);
        asked.on("upgrade", (answer, socket) => (socket.destroy(), resolve({ status: answer.statusCode!, headers: answer.headers, body: Buffer.alloc(0) })));
        asked.on("response", (answer) => {
          const chunks: Buffer[] = [];
          answer.on("data", (chunk: Buffer) => (chunks.push(chunk), headers["x-leave"] && asked.destroy())).on("end", () => resolve({ status: answer.statusCode!, headers: answer.headers, body: Buffer.concat(chunks) }));
          answer.on("error", () => resolve({ status: 0, headers: {}, body: Buffer.alloc(0) }));
        });
        asked.end();
      });
    return ask;
  }
  const saying = (raw: string) => portOf(createTcpServer((socket) => void socket.on("error", () => {}).once("data", () => socket.end(raw))));

  it("takes an answer Node wouldn't send for a broken one, rather than ending the API", async () => {
    const odd = await preview(await saying("HTTP/1.1 099 Odd\r\nContent-Type: text/html\r\nContent-Length: 2\r\n\r\nok"));
    expect((await odd()).status).toBe(502);
    expect((await odd({ "sec-fetch-dest": "iframe" })).status).toBe(502);
    const trailers = await preview(await saying("HTTP/1.1 200 OK\r\nTrailer: X-Sum\r\nContent-Length: 2\r\n\r\nok"));
    expect(await trailers()).toMatchObject({ status: 200, body: Buffer.from("ok") });
  });

  it("doesn't unpack a small page that turns out to be enormous", async () => {
    const page = gzipSync(Buffer.alloc(60 * 1024 * 1024));
    const ask = await preview(await portOf(createServer((_req, res) => res.writeHead(200, { "content-type": "text/html", "content-encoding": "gzip" }).end(page))));
    const answer = await ask({ "sec-fetch-dest": "iframe" });
    // As it came, for the browser to unpack or not.
    expect(answer.headers["content-encoding"]).toBe("gzip");
    expect(answer.body.equals(page)).toBe(true);
    const usual = await preview(await portOf(createServer((_req, res) => res.writeHead(200, { "content-type": "text/html", "content-encoding": "gzip" }).end(gzipSync("<p>hello")))));
    expect((await usual({ "sec-fetch-dest": "iframe" })).body.toString()).toBe('<script src="/__cc/bridge.js"></script><p>hello');
    expect(gunzipSync(page).length).toBe(60 * 1024 * 1024);
  });

  it("lets the room's server go when the person does", async () => {
    let gone = false;
    const ask = await preview(await portOf(createServer((_req, res) => (res.on("close", () => (gone = true)), res.writeHead(200, { "content-type": "text/event-stream" }).write("data: 1\n\n")))));
    await ask({ "x-leave": "1" });
    await vi.waitFor(() => expect(gone).toBe(true), { timeout: 2_000 });
  });

  it("says who may run code in the room, and lets go of what they opened when they can't any more", async () => {
    const asked: unknown[] = [];
    const theirs: unknown[] = [];
    const runner = await portOf(createServer((req, res) => (asked.push(req.headers.authorization), theirs.push(req.headers[THEIR_AUTHORIZATION]), res.end("ok"))));
    for (const [role, authorization] of [["viewer", "Bearer runner"], ["runner", "Bearer may run"], ["editor", "Bearer may run"]] as const) {
      const live: { stillAllowed?: (role: string) => boolean } = {};
      await (await preview(runner, () => role, live))({ authorization: "Bearer their own" });
      expect(asked.pop()).toBe(authorization);
      // Theirs goes along under another name, for the server in the sandbox.
      expect(theirs.pop()).toBe("Bearer their own");
      expect(live.stillAllowed!("viewer")).toBe(role === "viewer");
      expect(live.stillAllowed!("runner")).toBe(true);
    }
    await (await preview(runner))({ [THEIR_AUTHORIZATION]: "Bearer under our name" });
    expect(theirs.pop()).toBeUndefined();
  });

  it("takes nothing from another room's page, which a browser sends this room's cookie with", async () => {
    const asked: string[] = [];
    const server = createServer((req, res) => (asked.push(String(req.headers.origin)), res.end("the room's")));
    server.on("upgrade", (req, socket) => (asked.push(String(req.headers.origin)), socket.end("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n")));
    const ask = await preview(await portOf(server));
    const socket = { connection: "Upgrade", upgrade: "websocket" };
    const other = "http://p3000-other2.preview.localhost:8080";
    expect((await ask({ origin: other })).status).toBe(403);
    expect((await ask({ origin: other, ...socket })).status).toBe(403);
    expect(asked).toEqual([]);
    // The room's own servers talk to each other, and its page to its own.
    for (const origin of ["http://p3000-team22.preview.localhost:8080", "http://p5173-team22.preview.localhost:8080"]) {
      expect((await ask({ origin })).status).toBe(200);
      expect((await ask({ origin, ...socket })).status).toBe(101);
    }
  });

  it("gives a server that compares a page's origin with Host alone the room's page as its own, and nobody else's", async () => {
    const asked: unknown[] = [];
    const server = createServer((req, res) => (asked.push(req.headers.origin), res.end("ok")));
    server.on("upgrade", (req, socket) => (asked.push(req.headers.origin), socket.end("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n")));
    const ask = await preview(await portOf(server));
    const [own, here] = ["http://p3000-team22.preview.localhost:8080", "http://localhost:3000"];
    const socket = { connection: "Upgrade", upgrade: "websocket" };
    const told = async (headers: IncomingHttpHeaders, path?: string) => (await ask(headers, path), asked.pop());
    expect(await told({ origin: own, ...socket })).toBe(here);
    expect(await told({ origin: own }, "/$dwdsSseHandler?sseClientId=1")).toBe(here);
    // Rails and others compare it with X-Forwarded-Host, which stays as it is.
    expect(await told({ origin: own }, "/posts")).toBe(own);
    for (const origin of ["http://p5173-team22.preview.localhost:8080", "https://elsewhere.example", "null"]) {
      expect(await told({ origin, ...socket })).toBe(origin);
      expect(await told({ origin }, "/$dwdsSseHandler")).toBe(origin);
    }
    expect(await told(socket)).toBeUndefined();
    expect(comparesWithHost("/admin/login/", "theme=dark; csrftoken=abc")).toBe(true);
    expect(comparesWithHost("/admin/login/?next=/$dwdsSseHandler", "xcsrftoken=abc")).toBe(false);
  });
});

describe("preview addresses", () => {
  const hosts = new PreviewHosts("https://preview.example.net");
  it("gives each room and port one of its own, and reads it back", () => {
    const url = new URL(hosts.url({ roomId: "TEAM22", port: 5173 }, "/a?b=1"));
    expect(url.href).toBe("https://p5173-team22.preview.example.net/a?b=1");
    expect(hosts.parse(url.host)).toEqual({ roomId: "TEAM22", port: 5173 });
    expect(hosts.parse(url.host.toUpperCase())).toEqual({ roomId: "TEAM22", port: 5173 });
  });

  it.each([undefined, "", "preview.example.net", "p5173-team22.example.net", "p5173-team22.preview.example.net.evil.test", "x.p5173-team22.preview.example.net", "p99999-team22.preview.example.net", "p5173-team222.preview.example.net", "p5173-team22.preview.example.net:8080"])(
    "doesn't take %s for one",
    (host) => expect(hosts.parse(host)).toBeNull(),
  );

  it("has none when previews are off", () => {
    const off = new PreviewHosts(undefined);
    expect(off.enabled).toBe(false);
    expect(off.parse("p5173-team22.preview.example.net")).toBeNull();
    expect(() => off.url({ roomId: "TEAM22", port: 1234 })).toThrow(/PREVIEW_ORIGIN/);
  });
});
