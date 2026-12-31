import { signServiceToken, THEIR_AUTHORIZATION, verifyServiceToken } from "@codechatter/auth/service-token";
import { can, RoomCode, type RoomRole } from "@codechatter/contracts";
import { schema, type DbHandle } from "@codechatter/db";
import { Logger } from "@nestjs/common";
import { and, eq, gt } from "drizzle-orm";
import type { NextFunction, Request, Response } from "express";
import { createHash } from "node:crypto";
import { request, type IncomingHttpHeaders, type IncomingMessage, type Server } from "node:http";
import type { Duplex } from "node:stream";
import { brotliDecompressSync, gunzipSync, inflateSync } from "node:zlib";
import type { Redis } from "ioredis";

import type { Env } from "../config/env.js";
import type { RoomsService } from "../rooms/rooms.service.js";
import type { LiveSockets } from "../realtime/live-sockets.js";
import type { RunnerClient } from "../runner/runner.client.js";
import { previewPath } from "../runner/preview-path.js";
import { previewBridge } from "./preview-bridge.js";

/**
 * Live preview of dev servers running in a room's sandbox, on their own
 * origin: http://p3000-team22.preview.localhost:8080 (PREVIEW_ORIGIN in
 * production is a separate domain). The app's session cookie never reaches
 * that origin, so a page someone else wrote can't act as you in the app.
 *
 *   1. The app asks POST /api/rooms/:id/preview { port } for a link (room.view).
 *   2. The link carries a one-time, one-minute ticket: /__cc/auth?t=…
 *   3. That becomes a host-only cookie for this room and port only.
 *   4. Every request is checked (cookie + current room access) and forwarded
 *      to the runner, which tunnels it into the sandbox.
 *
 * The room's own browser shows the same pages in a frame (web components/room/browser). Its link asks for a cookie that works there (SameSite=None,
 * partitioned to the room's site), its pages may be framed by the app and nothing else, and each gets the bridge script (preview-bridge.ts), which tells
 * the room where it is, its console, its requests, and what was clicked in "click to code".
 */
const BRIDGE = "/__cc/bridge.js";
/** Pages bigger than this are passed on as they are, without the bridge. */
const MOST_PAGE_BYTES = 10 * 1024 * 1024;

/** Where to go after the link, if it's a path on this server. */
function safePath(to: string | null): string {
  return to && to.startsWith("/") && !to.startsWith("//") && !to.includes("\\") && to.length <= 2000 ? to : "/";
}

/**
 * Where the page's first tag of this kind ends, or -1. Its end is looked for once: a pattern for the whole tag starts over at each one that never ends, and a
 * page made of those would hold up the API, which is everyone's, for hours.
 */
function endOfTag(html: string, start: RegExp): number {
  const tag = start.exec(html);
  return tag ? html.indexOf(">", tag.index + tag[0].length - 1) + 1 || -1 : -1;
}

/** A page with the bridge in its head, so it runs before the page's own scripts. */
export function withBridge(html: string): string {
  const tag = `<script src="${BRIDGE}"></script>`;
  const head = endOfTag(html, /<head[\s>]/i);
  const at = head > 0 ? head : Math.max(0, endOfTag(html, /<html[\s>]/i));
  return html.slice(0, at) + tag + html.slice(at);
}

/** A framed page's headers: the room's site may frame it, and nothing else; its own frame rules would stop the room showing it. */
export function framedHeaders(headers: IncomingHttpHeaders, appOrigin: string): IncomingHttpHeaders {
  const out: IncomingHttpHeaders = { ...headers };
  delete out["x-frame-options"];
  for (const name of ["content-security-policy", "content-security-policy-report-only"] as const) {
    const policy = out[name];
    if (typeof policy !== "string") continue;
    const kept = policy
      .split(";")
      .map((part) => part.trim())
      .filter((part) => part && !/^frame-ancestors\b/i.test(part));
    out[name] = kept.length ? kept.join("; ") : undefined;
    if (!kept.length) delete out[name];
  }
  out["content-security-policy"] = [out["content-security-policy"], `frame-ancestors ${appOrigin}`].filter(Boolean).join("; ");
  return out;
}

/** Null for one that can't be read, or that's bigger unpacked than a page may be: a few kilobytes can hold gigabytes, and this is everyone's API. */
function decoded(body: Buffer, encoding: string | undefined): Buffer | null {
  const most = { maxOutputLength: MOST_PAGE_BYTES };
  try {
    if (!encoding || encoding === "identity") return body;
    if (encoding === "gzip" || encoding === "x-gzip") return gunzipSync(body, most);
    if (encoding === "br") return brotliDecompressSync(body, most);
    if (encoding === "deflate") return inflateSync(body, most);
    return null;
  } catch {
    return null;
  }
}

/**
 * How an answer starts, as the room's program gave it. That can be anything, and Node throws on what HTTP doesn't allow (a status of 099): thrown in a listener,
 * nothing would catch it, and the API would end for everyone. False when it couldn't be passed on, and has been answered.
 */
function startAnswer(res: Response, status: number | undefined, { trailer: _trailer, ...headers }: IncomingHttpHeaders): boolean {
  try {
    // Trailers don't go through here, so what names them doesn't either: Node throws on it for an answer that isn't in chunks.
    res.writeHead(status ?? 502, headers);
    return true;
  } catch {
    res.status(502).type("text/plain").send("What that port answered isn't one a browser can be given.");
    return false;
  }
}

const COOKIE = "cc_preview";

/**
 * Whether what's asked for is refused by a server that compares the page's Origin with Host alone. The runner gives Host as localhost, since Vite and others
 * serve no name they don't know, so to such a server the room's own page looks like another site. These are the ones we know: Flutter's connection to the open
 * page, without which its web version never starts, and Django's forms. Others compare with X-Forwarded-Host (Rails, React Router), and would refuse the reverse.
 */
export function comparesWithHost(url: string | undefined, cookies: string | undefined): boolean {
  return (url ?? "").split("?")[0]!.endsWith("/$dwdsSseHandler") || /(?:^|;\s*)csrftoken=/.test(cookies ?? "");
}
const HOST = /^p(\d{2,5})-([a-z0-9]{6})\.(.+)$/;

export type PreviewTarget = { roomId: string; port: number };

export class PreviewHosts {
  private readonly origin: URL | null;

  constructor(previewOrigin: string | undefined) {
    this.origin = previewOrigin ? new URL(previewOrigin) : null;
  }

  get enabled(): boolean {
    return this.origin !== null;
  }

  url(target: PreviewTarget, path = "/"): string {
    if (!this.origin) throw new Error("PREVIEW_ORIGIN is not configured");
    return `${this.origin.protocol}//p${target.port}-${target.roomId.toLowerCase()}.${this.origin.host}${path}`;
  }

  /** The room and port a Host header points at, if it's one of our preview hosts. */
  parse(host: string | undefined): PreviewTarget | null {
    if (!this.origin || !host) return null;
    const match = HOST.exec(host.toLowerCase());
    if (!match || match[3] !== this.origin.host) return null;
    const roomId = match[2]!.toUpperCase();
    const port = Number(match[1]);
    if (!RoomCode.safeParse(roomId).success || port < 1 || port > 65535) return null;
    return { roomId, port };
  }

  get secure(): boolean {
    return this.origin?.protocol === "https:";
  }

  /**
   * Whether a request comes from another room's page. Every preview is on the same site to a browser, so one room's page can have it send another room's
   * cookie, and use that room's servers as whoever is looking. A page can't change what the browser says here, and none of the app's own is one of these.
   */
  fromAnotherRoom(origin: string | undefined, target: PreviewTarget): boolean {
    const from = origin ? this.parse(URL.parse(origin)?.host) : null;
    return from !== null && from.roomId !== target.roomId;
  }
}

type Deps = { env: Env; hosts: PreviewHosts; rooms: RoomsService; runner: RunnerClient; redis: Redis; live: LiveSockets; db: DbHandle["db"] };
type Opener = { id: string; name: string; sessionId: string };
/** `mayRun`: they may run code in the room. The runner shows anyone else only what the room's own programs listen on (preview-ports.ts there). */
type Viewer = Opener & { mayRun: boolean };

export function createPreviewTicket(deps: Pick<Deps, "env" | "hosts">, target: PreviewTarget, user: Opener, options: { path?: string; frame?: boolean } = {}): string {
  const ticket = signServiceToken(deps.env.SERVICE_SECRET, { aud: "preview", sub: `${target.roomId}:${target.port}`, uid: user.id, name: user.name, sid: user.sessionId }, 60);
  const extra = `${options.path && options.path !== "/" ? `&to=${encodeURIComponent(safePath(options.path))}` : ""}${options.frame ? "&frame=1" : ""}`;
  return deps.hosts.url(target, `/__cc/auth?t=${encodeURIComponent(ticket)}${extra}`);
}

function readCookie(header: string | undefined, name: string): string | undefined {
  for (const part of (header ?? "").split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return decodeURIComponent(rest.join("="));
  }
  return undefined;
}

/** The request's Cookie header without our own preview cookie (the dev server has no business seeing it). */
function withoutOurCookie(header: string | undefined): string | undefined {
  const kept = (header ?? "")
    .split(";")
    .map((p) => p.trim())
    .filter((p) => p && !p.startsWith(`${COOKIE}=`));
  return kept.length ? kept.join("; ") : undefined;
}

export function previewProxy(deps: Deps) {
  const logger = new Logger("PreviewProxy");
  const access = new Map<string, { roomId: string; userId: string; sessionId: string; mayRun: boolean; until: number }>();
  /** Counts what may have made an answer out of date while it was being asked for. */
  let changes = 0;
  const forget = (outdated: (remembered: { roomId: string; userId: string; sessionId: string }) => boolean) => {
    changes += 1;
    for (const [key, remembered] of access) if (outdated(remembered)) access.delete(key);
  };
  deps.live.onChange((change) => forget(({ roomId, userId }) => roomId === change.roomId && (!change.userId || userId === change.userId)));
  deps.live.onSessionEnded((ended) => forget(({ sessionId }) => sessionId === ended));

  /** Our cookie lasts longer than a sign-in may, so it's only good while the one it came from is. */
  async function signedIn(sessionId: string, userId: string): Promise<boolean> {
    const { session } = schema;
    const [found] = await deps.db.select({ id: session.id }).from(session).where(and(eq(session.id, sessionId), eq(session.userId, userId), gt(session.expiresAt, new Date()))).limit(1);
    return Boolean(found);
  }

  /** Cookie valid for this exact room and port, from a sign-in that hasn't ended, and the person still has access. */
  async function viewer(req: IncomingMessage, target: PreviewTarget): Promise<Viewer | null> {
    const claims = verifyServiceToken(deps.env.SERVICE_SECRET, readCookie(req.headers.cookie, COOKIE), "preview");
    if (!claims || claims.sub !== `${target.roomId}:${target.port}` || !claims.uid || !claims.sid) return null;
    const key = `${claims.sid}:${target.roomId}`;
    const remembered = access.get(key);
    let mayRun = remembered?.mayRun ?? false;
    if ((remembered?.until ?? 0) < Date.now()) {
      const asked = changes;
      if (!(await signedIn(claims.sid, claims.uid))) return null;
      try {
        mayRun = can((await deps.rooms.require(target.roomId, claims.uid, "room.view")).role, "code.run");
      } catch {
        return null;
      }
      if (access.size > 10_000) access.clear();
      if (asked === changes) access.set(key, { roomId: target.roomId, userId: claims.uid, sessionId: claims.sid, mayRun, until: Date.now() + 30_000 });
    }
    return { id: claims.uid, name: claims.name ?? "Someone", sessionId: claims.sid, mayRun };
  }

  /** Someone who could run code when this opened, and can't now, may have a port open that isn't theirs any more. */
  const stillTheirs = (user: Viewer) => (role: RoomRole) => !user.mayRun || can(role, "code.run");

  function forwardHeaders(req: IncomingMessage, target: PreviewTarget, user: Viewer, socket = false) {
    const headers: Record<string, string | string[]> = {};
    for (const [name, value] of Object.entries(req.headers)) if (value !== undefined) headers[name] = value;
    // Node rejects a header set to undefined, so drop Cookie when ours was the only one.
    const cookie = withoutOurCookie(req.headers.cookie);
    if (cookie) headers.cookie = cookie;
    else delete headers.cookie;
    // A page signs in to its own server with this.
    delete headers[THEIR_AUTHORIZATION];
    if (headers.authorization) headers[THEIR_AUTHORIZATION] = headers.authorization;
    headers.authorization = deps.runner.headers(target.roomId, user, user).authorization!;
    // Servers check a WebSocket's Origin against Host, or for localhost. One from anywhere else goes on as it came, for the server to refuse.
    if (headers.origin === deps.hosts.url(target, "") && (socket || comparesWithHost(req.url, cookie))) headers.origin = `http://localhost:${target.port}`;
    return headers;
  }

  const runnerPath = (target: PreviewTarget, url: string | undefined) => previewPath(target.roomId, target.port, url?.startsWith("/") ? url : "/");

  const runnerUrl = new URL(deps.env.RUNNER_URL);

  /** Express middleware: handles every request whose Host is a preview host. */
  const http = (req: Request, res: Response, next: NextFunction) => {
    const target = deps.hosts.parse(req.headers.host);
    if (!target) return next();
    void (async () => {
      const url = new URL(req.url, "http://preview");
      const appOrigin = new URL(deps.env.APP_URL).origin;
      if (url.pathname === BRIDGE) {
        res.status(200).set({ "content-type": "text/javascript; charset=utf-8", "cache-control": "no-store" }).send(previewBridge(appOrigin));
        return;
      }
      if (url.pathname === "/__cc/auth") {
        const ticket = url.searchParams.get("t") ?? "";
        const claims = verifyServiceToken(deps.env.SERVICE_SECRET, ticket, "preview");
        const fresh =
          claims?.sub === `${target.roomId}:${target.port}` &&
          (await deps.redis.set(`preview:ticket:${createHash("sha256").update(ticket).digest("hex")}`, "1", "EX", 120, "NX")) === "OK";
        if (!claims || !fresh) {
          res.status(403).type("text/plain").send("This preview link has expired. Open the preview again from the room.");
          return;
        }
        const cookie = signServiceToken(deps.env.SERVICE_SECRET, { aud: "preview", sub: claims.sub, uid: claims.uid, name: claims.name, sid: claims.sid }, 12 * 3600);
        // In the room's browser the page is in a frame on another site: its cookie must be sent there (SameSite=None, which needs Secure: browsers
        // allow that on http://*.localhost too), kept to frames on the room's site (partitioned).
        const framed = url.searchParams.get("frame") === "1";
        res.cookie(COOKIE, cookie, framed ? { httpOnly: true, sameSite: "none", secure: true, partitioned: true, path: "/", maxAge: 12 * 3600 * 1000 } : { httpOnly: true, sameSite: "lax", secure: deps.hosts.secure, path: "/", maxAge: 12 * 3600 * 1000 });
        res.redirect(302, safePath(url.searchParams.get("to")));
        return;
      }
      const user = deps.hosts.fromAnotherRoom(req.headers.origin, target) ? null : await viewer(req, target);
      if (!user) {
        res.status(403).type("text/plain").send("Open this preview from the room (you need access to the room).");
        return;
      }
      const path = runnerPath(target, req.url);
      if (!path) {
        res.status(400).type("text/plain").send("That address leaves the preview.");
        return;
      }
      // A page shown in the room's browser: asked for uncompressed, so the bridge can go in it.
      const framed = req.headers["sec-fetch-dest"] === "iframe" && req.method === "GET";
      const headers = forwardHeaders(req, target, user);
      if (framed) headers["accept-encoding"] = "identity";
      const upstream = request({
        protocol: runnerUrl.protocol,
        hostname: runnerUrl.hostname,
        port: runnerUrl.port,
        method: req.method,
        path,
        headers,
      });
      // Some answers never end (server-sent events, a long download), so they stop when the person may no longer look.
      const unwatch = deps.live.watch(target.roomId, user.id, stillTheirs(user), () => {
        upstream.destroy();
        res.destroy();
      }, user.sessionId);
      // It goes when they do, answered in full or not: an event stream would otherwise stay open for nobody, here and in the sandbox.
      res.once("close", () => {
        unwatch();
        upstream.destroy();
      });
      upstream.on("response", (answer) => {
        const html = /^text\/html\b/i.test(String(answer.headers["content-type"] ?? ""));
        if (!framed || !html) {
          if (startAnswer(res, answer.statusCode, framed ? framedHeaders(answer.headers, appOrigin) : answer.headers)) answer.pipe(res);
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        let passed = false;
        answer.on("data", (chunk: Buffer) => {
          if (passed) return;
          size += chunk.length;
          chunks.push(chunk);
          // Too big to hold: what's come so far, then the rest, as it is.
          if (size > MOST_PAGE_BYTES) {
            passed = true;
            if (!startAnswer(res, answer.statusCode, framedHeaders(answer.headers, appOrigin))) return;
            res.write(Buffer.concat(chunks));
            answer.pipe(res);
          }
        });
        answer.on("end", () => {
          if (passed) return;
          const raw = Buffer.concat(chunks);
          const body = decoded(raw, typeof answer.headers["content-encoding"] === "string" ? answer.headers["content-encoding"].toLowerCase() : undefined);
          const out = framedHeaders(answer.headers, appOrigin);
          if (!body) {
            if (startAnswer(res, answer.statusCode, out)) res.end(raw);
            return;
          }
          const page = Buffer.from(withBridge(body.toString("utf8")), "utf8");
          delete out["content-encoding"];
          delete out["transfer-encoding"];
          out["content-length"] = String(page.length);
          if (startAnswer(res, answer.statusCode, out)) res.end(page);
        });
        answer.on("error", () => res.destroy());
      });
      upstream.on("error", (error) => {
        logger.warn(`preview ${target.roomId}:${target.port}: ${error.message}`);
        if (!res.headersSent) res.status(502).type("text/plain").send("The sandbox preview isn't reachable right now.");
        else res.destroy();
      });
      req.pipe(upstream);
    })().catch((error: unknown) => {
      logger.warn(`preview failed: ${String(error)}`);
      if (res.headersSent) return;
      // Details help in development; production gets a plain message.
      const detail = deps.env.NODE_ENV === "production" ? "" : `\n\n${error instanceof Error ? (error.stack ?? error.message) : String(error)}`;
      res.status(500).type("text/plain").send(`The preview hit an unexpected error.${detail}`);
    });
  };

  /** WebSocket upgrades on preview hosts (dev-server hot reload). */
  const attach = (server: Server) => {
    server.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
      const target = deps.hosts.parse(req.headers.host);
      if (!target) return; // not a preview host: Socket.IO or the terminal proxy handle it
      void (async () => {
        const user = deps.hosts.fromAnotherRoom(req.headers.origin, target) ? null : await viewer(req, target);
        if (!user) {
          socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
          return;
        }
        const path = runnerPath(target, req.url);
        if (!path) {
          socket.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
          return;
        }
        const upstream = request({
          protocol: runnerUrl.protocol,
          hostname: runnerUrl.hostname,
          port: runnerUrl.port,
          method: req.method,
          path,
          headers: forwardHeaders(req, target, user, true),
        });
        // They may leave while the sandbox is still starting: then there's nobody to keep the way open for.
        socket.once("close", () => upstream.destroy());
        upstream.on("upgrade", (answer, upstreamSocket, upstreamHead) => {
          if (socket.destroyed) return void upstreamSocket.destroy();
          const lines = [`HTTP/1.1 ${answer.statusCode ?? 101} ${answer.statusMessage ?? "Switching Protocols"}`];
          for (let i = 0; i < answer.rawHeaders.length; i += 2) lines.push(`${answer.rawHeaders[i]}: ${answer.rawHeaders[i + 1]}`);
          socket.write(`${lines.join("\r\n")}\r\n\r\n`);
          if (upstreamHead.length) socket.write(upstreamHead);
          if (head.length) upstreamSocket.write(head);
          upstreamSocket.pipe(socket).pipe(upstreamSocket);
          const close = () => {
            socket.destroy();
            upstreamSocket.destroy();
          };
          socket.on("error", close);
          upstreamSocket.on("error", close);
          // Hot reload's socket stays open, so it ends when they can't look any more.
          const unwatch = deps.live.watch(target.roomId, user.id, stillTheirs(user), close, user.sessionId);
          socket.once("close", unwatch);
        });
        // Not read any further, so it's let go: left half read, it would stay open.
        upstream.on("response", (answer) => socket.end(`HTTP/1.1 ${answer.statusCode ?? 502} Bad Gateway\r\nConnection: close\r\n\r\n`, () => answer.destroy()));
        upstream.on("error", () => socket.destroy());
        upstream.end();
      })().catch(() => socket.destroy());
    });
  };

  return { http, attach };
}
