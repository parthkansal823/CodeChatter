import { Agent, request, type IncomingMessage, type ServerResponse } from "node:http";
import { pipeline, type Duplex } from "node:stream";

import { THEIR_AUTHORIZATION } from "@codechatter/auth/service-token";

import { log, messageOf } from "./log.js";
import type { RoomSession } from "./room-session.js";
import { SandboxUnavailableError } from "./sandbox.js";

/** /rooms/:id/preview/:port/<path> — the API forwards preview-origin traffic here. */
export const PREVIEW_PATH = /^\/rooms\/([A-Z0-9]{6})\/preview\/(\d{2,5})(\/.*)?$/;

const PREVIEW_START = /^\/rooms\/[A-Z0-9]{6}\/preview\/\d{2,5}(?=\/|$)/;

/**
 * Where a request goes, or null for an address that isn't one, or for one sent to a room's preview that a URL parser would take somewhere else ("…/preview/3000/../../terminal").
 * People who may only look reach previews, so the API refuses these too (apps/api/src/runner/preview-path.ts); this is in case it's ever missed.
 */
export function requestUrl(raw: string | undefined): URL | null {
  const url = URL.parse(raw ?? "/", "http://runner");
  const asked = PREVIEW_START.exec((raw ?? "").split("?")[0]!)?.[0];
  return url && asked && PREVIEW_START.exec(url.pathname)?.[0] !== asked ? null : url;
}

const HOP_BY_HOP = new Set(["authorization", THEIR_AUTHORIZATION, "connection", "keep-alive", "proxy-connection", "transfer-encoding", "upgrade"]);

/** Request headers for the dev server: our auth replaced by the person's own, if they sent any, and Host rewritten so Vite and friends accept it. */
function forwardHeaders(req: IncomingMessage, port: number): Record<string, string | string[]> {
  const headers: Record<string, string | string[]> = {};
  for (const [name, value] of Object.entries(req.headers)) {
    if (value !== undefined && !HOP_BY_HOP.has(name)) headers[name] = value;
  }
  const theirs = req.headers[THEIR_AUTHORIZATION];
  if (theirs) headers.authorization = theirs;
  headers.host = `localhost:${port}`;
  return headers;
}

function explain(res: ServerResponse, status: number, page: { title: string; heading: string; text: string; reason?: string }, headers: Record<string, string> = {}): void {
  const plain = (text: string) => text.replace(/[<>&]/g, "");
  res.writeHead(status, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", ...headers });
  res.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${plain(page.title)}</title>
<body style="font:15px/1.5 system-ui,sans-serif;display:grid;place-items:center;min-height:90vh;margin:0;color:#444">
<div style="max-width:28rem;padding:2rem"><p style="font-weight:600;color:#111">${plain(page.heading)}</p>
<p>${plain(page.text)}</p>
${page.reason ? `<p style="font-size:13px;color:#888">${plain(page.reason)}</p>` : ""}</div></body>`);
}

const notListening = (res: ServerResponse, port: number, reason: string) =>
  explain(
    res,
    502,
    {
      title: `Waiting for port ${port}`,
      heading: `Nothing is answering on port ${port} yet`,
      text: `Start your server in the room (press Run, or use the terminal), make sure it listens on port ${port}, and this page reloads by itself.`,
      reason,
    },
    { refresh: "3" },
  );

/**
 * The HTTP agent for one request: it hands out that request's own tunnel and never keeps
 * it. Node's global agent keeps sockets for reuse (keep-alive, since Node 19) under one
 * name for every room ("localhost:80"), so a later request, perhaps for another room's
 * preview, could be sent down an earlier request's tunnel while its own tunnel leaked;
 * with a page's dozens of module requests at once (SvelteKit's), some never came back.
 */
class TunnelAgent extends Agent {
  constructor(private readonly tunnel: Duplex) {
    super({ keepAlive: false, maxSockets: 1 });
  }

  override createConnection(): Duplex {
    return this.tunnel;
  }
}

/**
 * Passes on how a dev server's answer starts, or says why it can't. Whatever program is on that port may say anything, and Node throws on what HTTP doesn't
 * allow (a status of 099): thrown in a listener, nothing would catch that, and the runner would end for every room.
 */
function startAnswer(answer: IncomingMessage, res: ServerResponse, port: number): boolean {
  // Trailers don't go through here, so what names them doesn't either: Node throws on it for an answer that isn't in chunks.
  const { trailer: _trailer, ...headers } = answer.headers;
  try {
    res.writeHead(answer.statusCode ?? 502, headers);
    return true;
  } catch (error) {
    explain(res, 502, { title: `Port ${port}`, heading: "That answer can't be shown", text: `What port ${port} answered isn't one a browser can be given.`, reason: error instanceof Error ? error.message : "" });
    return false;
  }
}

/** What someone asked to see. `mayRun`: they can run code in the room, so every port is theirs. */
export type Asked = { port: number; mayRun: boolean };

/** Why a port isn't shown to someone who can't run code here, or null when it is (preview-ports.ts). */
async function whyNot(session: RoomSession, { port, mayRun }: Asked): Promise<"kept" | "busy" | null> {
  if (mayRun) return null;
  try {
    const kind = await session.previewPorts.kind(port);
    return kind === "page" || kind === "nobody" ? null : kind === "busy" ? "busy" : "kept";
  } catch (error) {
    log.warn(`room ${session.roomId}: port ${port} not shown, as it couldn't be looked at: ${messageOf(error)}`);
    return "busy";
  }
}

/** HTTP request to a dev server inside the sandbox, over the agent tunnel. */
export async function proxyPreviewHttp(session: RoomSession, asked: Asked, path: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const { port } = asked;
  try {
    await session.ready();
  } catch (error) {
    if (!(error instanceof SandboxUnavailableError)) throw error;
    return explain(res, 503, { title: "The sandbox can't start", heading: "The room's sandbox can't start", text: error.message });
  }
  session.touch();
  const why = await whyNot(session, asked);
  if (why === "kept") return explain(res, 403, { title: `Port ${port}`, heading: "This port isn't a page to look at", text: `A debugger or one of the room's tools is on port ${port}. Only people who can run code in this room can open it.` });
  if (why === "busy") return explain(res, 503, { title: `Waiting for port ${port}`, heading: `Port ${port} is taking its time`, text: "This page reloads by itself." }, { refresh: "3" });
  let tunnel: Duplex;
  try {
    tunnel = await session.tunnels.open(port);
  } catch (error) {
    return notListening(res, port, error instanceof Error ? error.message : "");
  }
  // They left while the sandbox was starting.
  if (res.destroyed) return void tunnel.destroy();
  const upstream = request({
    method: req.method,
    path,
    headers: forwardHeaders(req, port),
    agent: new TunnelAgent(tunnel),
  });
  // An answer may never end (an event stream): each side goes when the other does, or the tunnel stays open for nobody.
  res.on("close", () => upstream.destroy());
  upstream.on("response", (answer) => {
    if (startAnswer(answer, res, port)) pipeline(answer, res, () => {});
  });
  upstream.on("error", (error) => {
    if (res.destroyed) return;
    if (!res.headersSent) notListening(res, port, error.message);
    else res.destroy();
  });
  req.pipe(upstream);
}

/** WebSocket upgrade (hot reload in Vite, Next, webpack) passed through byte for byte. */
export async function proxyPreviewUpgrade(session: RoomSession, asked: Asked, path: string, req: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> {
  const { port } = asked;
  await session.ready();
  const why = await whyNot(session, asked);
  if (why) {
    socket.end(`HTTP/1.1 ${why === "kept" ? "403 Forbidden" : "503 Service Unavailable"}\r\nConnection: close\r\n\r\n`);
    return;
  }
  let tunnel: Duplex;
  try {
    tunnel = await session.tunnels.open(port);
  } catch {
    socket.end("HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n");
    return;
  }
  // They left while the sandbox was starting: nothing would ever close this one.
  if (socket.destroyed) return void tunnel.destroy();
  const lines = [`${req.method} ${path} HTTP/1.1`];
  for (let i = 0; i < req.rawHeaders.length; i += 2) {
    const name = req.rawHeaders[i]!;
    const lower = name.toLowerCase();
    if (lower === "authorization" || lower === "host") continue;
    lines.push(`${lower === THEIR_AUTHORIZATION ? "Authorization" : name}: ${req.rawHeaders[i + 1]}`);
  }
  lines.push(`Host: localhost:${port}`);
  tunnel.write(`${lines.join("\r\n")}\r\n\r\n`);
  if (head.length) tunnel.write(head);
  socket.pipe(tunnel).pipe(socket);
  const close = () => {
    socket.destroy();
    tunnel.destroy();
  };
  socket.on("error", close);
  tunnel.on("error", close);
  socket.on("close", close);
  tunnel.on("close", close);
  log.info(`preview websocket to port ${port} in ${session.roomId}`);
}
