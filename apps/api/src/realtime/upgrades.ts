/**
 * WebSockets asked of this server, before any of ours answers them. Node hands over a connection that asks for one with nothing listening for
 * its errors, and an error nobody listens for ends the process, for everyone. So these three stand between anyone at all and that:
 * a dropped connection is let go, an address that isn't one is refused, and a socket that breaks the protocol only closes itself.
 */
import type { IncomingMessage, Server } from "node:http";
import type { Duplex } from "node:stream";
import type { WebSocket, WebSocketServer } from "ws";

/** The address asked for, or null when it isn't one ("//", "//["), which a proxy in front may well pass on. */
export function upgradeUrl(req: IncomingMessage): URL | null {
  return URL.parse(req.url ?? "/", "http://api");
}

/** Attached before the rest. `ours` says whether something here will answer; nothing else would ever close the others. */
export function guardUpgrades(server: Server, ours: (req: IncomingMessage, url: URL) => boolean): void {
  server.on("upgrade", (req, socket) => {
    socket.on("error", () => socket.destroy());
    const url = upgradeUrl(req);
    if (url && ours(req, url)) return;
    socket.end(`HTTP/1.1 ${url ? "404 Not Found" : "400 Bad Request"}\r\nConnection: close\r\n\r\n`, () => socket.destroy());
  });
}

/** `wss.handleUpgrade`, for a socket whose mistakes (a message over the limit, a broken frame) are its own: ws closes it after saying so. */
export function acceptSocket(wss: WebSocketServer, req: IncomingMessage, socket: Duplex, head: Buffer, use: (client: WebSocket) => void): void {
  wss.handleUpgrade(req, socket, head, (client) => {
    client.on("error", () => {});
    use(client);
  });
}
