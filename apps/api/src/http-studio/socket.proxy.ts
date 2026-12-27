import type { Auth, OriginPolicy } from "@codechatter/auth";
import { can, HTTP_STUDIO_LIMITS, LIVE_LIMITS, ROOM_ACCESS_CLOSE, RoomCode } from "@codechatter/contracts";
import { Logger } from "@nestjs/common";
import { fromNodeHeaders } from "better-auth/node";
import type { Server } from "node:http";
import { WebSocketServer } from "ws";

import type { LiveSockets } from "../realtime/live-sockets.js";
import { acceptSocket, upgradeUrl } from "../realtime/upgrades.js";
import type { RoomsService } from "../rooms/rooms.service.js";
import type { HttpStudioService } from "./http-studio.service.js";
import { relaySocket, type SocketLimits } from "./socket-relay.js";
import { TransportError } from "./transport.js";

export const REQUEST_SOCKET_PATH = "/ws/request";
/** A message at its limit, with every character escaped twice over in the JSON around it. */
const MOST_FROM_BROWSER = 8 * 1024 * 1024;
const LIMITS: SocketLimits = { ...LIVE_LIMITS, openingMs: HTTP_STUDIO_LIMITS.timeoutMs };

/**
 * API Studio's WebSocket requests: /ws/request?room=ID (same origin via Caddy, so the session cookie comes with the upgrade). The API checks the
 * Origin, the session and `code.run`, as for an ordinary request, then connects for the person (socket-relay.ts) through the same guard. It closes when
 * they lose that right or sign out (LiveSockets).
 */
export function attachRequestSocket(server: Server, deps: { auth: Auth; origins: OriginPolicy; rooms: RoomsService; studio: HttpStudioService; live: LiveSockets }) {
  const logger = new Logger("RequestSocket");
  const wss = new WebSocketServer({ noServer: true, maxPayload: MOST_FROM_BROWSER, perMessageDeflate: false });

  server.on("upgrade", (req, socket, head) => {
    const url = upgradeUrl(req);
    if (url?.pathname !== REQUEST_SOCKET_PATH) return;
    const reject = (status: string) => {
      socket.write(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
      socket.destroy();
    };
    void (async () => {
      if (!deps.origins.isAllowed(req.headers.origin)) return reject("403 Forbidden");
      const session = await deps.auth.api.getSession({ headers: fromNodeHeaders(req.headers) }).catch(() => null);
      if (!session) return reject("401 Unauthorized");
      const room = RoomCode.safeParse(url.searchParams.get("room"));
      if (!room.success) return reject("404 Not Found");
      const roomId = room.data;
      const user = { id: session.user.id, name: session.user.name };
      const mayRun = () => deps.rooms.require(roomId, user.id, "code.run");
      try {
        await mayRun();
      } catch {
        return reject("403 Forbidden");
      }
      acceptSocket(wss, req, socket, head, (client) => {
        const relay = relaySocket(client, {
          limits: LIMITS,
          admit: async () => {
            // Asked again now that a change of rights would be heard: one just before is seen here.
            await mayRun().catch(() => {
              throw new TransportError("invalid_request", "You can't send requests in this room any more.");
            });
            const limit = await deps.studio.allow(user.id);
            if (!limit.allowed) throw new TransportError("too_many_open", limit.message);
            return deps.studio.holdOpen(user.id);
          },
          prepare: (input) => deps.studio.socketTarget(roomId, user, input),
        });
        const unwatch = deps.live.watch(roomId, user.id, (role) => can(role, "code.run"), () => relay.end("access", ROOM_ACCESS_CLOSE.code, ROOM_ACCESS_CLOSE.reason), session.session.id);
        client.on("close", unwatch);
      });
    })().catch((error: unknown) => {
      logger.warn(`request socket failed: ${String(error)}`);
      reject("500 Internal Server Error");
    });
  });
}
