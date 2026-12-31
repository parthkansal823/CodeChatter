import type { Auth, AuthSession, OriginPolicy } from "@codechatter/auth";
import {
  ROOM_ACCESS_CHANNEL,
  SESSION_ENDED_CHANNEL,
  parseRoomAccessMessage,
  RoomCode,
  RunInput,
  RunStartInput,
  RunStopInput,
  SendMessageInput,
  type Ack,
  type ChatMessage,
  type ClientToServerEvents,
  type RunExit,
  type RunInfo,
  type RunSnapshot,
  type ServerToClientEvents,
} from "@codechatter/contracts";
import { Inject, Logger, type OnModuleDestroy } from "@nestjs/common";
import {
  ConnectedSocket,
  MessageBody,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
  type OnGatewayConnection,
  type OnGatewayDisconnect,
  type OnGatewayInit,
} from "@nestjs/websockets";
import { fromNodeHeaders } from "better-auth/node";
import type { Redis } from "ioredis";
import type { Server, Socket } from "socket.io";

import { CallsService } from "../calls/calls.service.js";
import { PersonLimit, tooManyRequests } from "../common/api-limits.js";
import type { Env } from "../config/env.js";
import { AUTH, ENV, ORIGINS, VALKEY } from "../infra/tokens.js";
import { MessagesService } from "../messages/messages.service.js";
import { bindSocketMetrics, chatMessages } from "../metrics/metrics.js";
import { NotificationsService } from "../notifications/notifications.service.js";
import { OrgUsageService } from "../orgs/org-usage.service.js";
import { RoomsService } from "../rooms/rooms.service.js";
import { queueRoomEvent, runEventOf } from "../automations/room-activity.js";
import { RunnerClient, RunnerUnavailableError } from "../runner/runner.client.js";
import { RoomWatchService } from "../security/room-watch.service.js";
import { StatusService } from "../status/status.service.js";
import { endFloods } from "./flood.js";
import { LiveSockets } from "./live-sockets.js";
import { TypedInput } from "./typed-input.js";

// `idle`: this tab says nobody has used it for a while.
type SocketData = { session: AuthSession; idle?: boolean };
type RoomSocket = Socket<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData>;
const channel = (roomId: string) => `room:${roomId}`;
const OPEN_ROOMS_EVERY_MS = 60 * 60_000;
const userChannel = (userId: string) => `user:${userId}`;

/**
 * Room events over Socket.IO (chat now; notifications and run output next).
 * Same-origin through Caddy, so the session cookie authenticates the
 * handshake and the Origin header is checked. The Valkey adapter (main.ts)
 * fans every emit out to sockets on all API instances.
 */
// destroyUpgrade off: other WebSocket paths (/ws/terminal) share this HTTP
// server, and engine.io would otherwise drop their upgrades after 1 s.
// WebSocket only, as the browser asks for (lib/socket): without long polling there's no request body of someone else's to hold in memory.
@WebSocketGateway({ path: "/socket.io", serveClient: false, destroyUpgrade: false, transports: ["websocket"] })
export class EventsGateway implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect, OnModuleDestroy {
  private readonly logger = new Logger(EventsGateway.name);
  private accessChanges: Redis | null = null;
  private openRooms: NodeJS.Timeout | null = null;
  /** A message in the chat or a Run counts with a person's requests. Joining a room doesn't: many tabs coming back after a lost connection would use it up. */
  private readonly limit: PersonLimit;
  @WebSocketServer() server!: Server<ClientToServerEvents, ServerToClientEvents>;

  constructor(
    @Inject(AUTH) private readonly auth: Auth,
    @Inject(ORIGINS) private readonly origins: OriginPolicy,
    @Inject(VALKEY) private readonly valkey: Redis,
    private readonly rooms: RoomsService,
    private readonly messages: MessagesService,
    private readonly runner: RunnerClient,
    private readonly notifications: NotificationsService,
    private readonly live: LiveSockets,
    private readonly calls: CallsService,
    private readonly usage: OrgUsageService,
    private readonly watch: RoomWatchService,
    private readonly statuses: StatusService,
    @Inject(ENV) env: Env,
  ) {
    this.limit = new PersonLimit(valkey, env.API_RATE_LIMIT);
  }

  /**
   * Authenticate in middleware, which finishes before the connection is
   * accepted. (Doing it in handleConnection raced the client's first
   * "room:join", which could arrive before the session was attached.)
   */
  afterInit(server: Server) {
    bindSocketMetrics(server);
    // A room left open in a tab for months is in use, though nobody opens it again.
    this.openRooms = setInterval(() => {
      const names = [...server.of("/").adapter.rooms.keys()].filter((name) => name.startsWith("room:"));
      this.rooms.opened(names.map((name) => name.slice("room:".length)));
    }, OPEN_ROOMS_EVERY_MS);
    this.openRooms.unref();
    // A separate connection: a subscribed one can't do anything else.
    this.accessChanges = this.valkey.duplicate();
    this.accessChanges.on("message", (channelName, message: string) => {
      if (channelName === SESSION_ENDED_CHANNEL) {
        void this.sessionEnded(message).catch((error: unknown) => this.logger.warn(`session ended: ${String(error)}`));
        return;
      }
      const change = parseRoomAccessMessage(message);
      void Promise.allSettled([this.recheckListeners(change.roomId, change.userId), this.live.recheck(change), this.calls.recheck(change), this.messages.unreadAccessChanged(change.roomId, change.userId)]).then((results) => {
        for (const result of results) if (result.status === "rejected") this.logger.warn(`room access: ${String(result.reason)}`);
      });
    });
    void this.accessChanges.subscribe(ROOM_ACCESS_CHANNEL, SESSION_ENDED_CHANNEL);
    this.notifications.setPush((userId, item) => this.server.to(userChannel(userId)).emit("notification:new", item));
    this.messages.setUnreadPush((userId, event) => this.server.to(userChannel(userId)).emit("chat:unread", event));
    this.statuses.setLive(
      (userIds, event) => this.server.to(userIds.map(userChannel)).emit("status:changed", event),
      // Every server's: someone's phone may be connected to another one.
      async (userId) => (await this.server.in(userChannel(userId)).fetchSockets()).map((socket) => (socket.data as SocketData).idle === true),
    );
    server.use(async (socket, next) => {
      try {
        if (!this.origins.isAllowed(socket.handshake.headers.origin)) return next(new Error("forbidden origin"));
        const session = await this.auth.api.getSession({ headers: fromNodeHeaders(socket.handshake.headers) });
        if (!session) return next(new Error("not signed in"));
        (socket as RoomSocket).data.session = session;
        endFloods(socket, () => this.logger.warn(`ended a connection that sent without stopping, of ${session.user.id}`));
        // Their own channel, for notifications wherever they're signed in.
        void socket.join(userChannel(session.user.id));
        next();
      } catch (error) {
        this.logger.warn(`socket auth failed: ${String(error)}`);
        next(new Error("auth failed"));
      }
    });
  }

  onModuleDestroy() {
    if (this.openRooms) clearInterval(this.openRooms);
    this.accessChanges?.disconnect();
  }

  /** A tab opened or closed: both can change whether every tab they have is unused. */
  handleConnection(socket: RoomSocket) {
    // Signed out while it was connecting: it wasn't among the connections closed then.
    if (socket.data.session && this.live.endedLately(socket.data.session.session.id)) return void socket.disconnect(true);
    if (socket.data.session) this.statuses.tabsChanged(socket.data.session.user.id);
  }

  handleDisconnect(socket: RoomSocket) {
    if (socket.data.session) this.statuses.tabsChanged(socket.data.session.user.id);
  }

  @SubscribeMessage("status:idle")
  idle(@ConnectedSocket() socket: RoomSocket, @MessageBody() idle: unknown) {
    if (!socket.data.session || typeof idle !== "boolean" || idle === (socket.data.idle ?? false)) return;
    socket.data.idle = idle;
    this.statuses.tabsChanged(socket.data.session.user.id);
  }

  /** A session signed out, on this instance or another: nothing connected on it stays connected. */
  private async sessionEnded(sessionId: string): Promise<void> {
    this.live.sessionEnded(sessionId);
    const calls = this.calls.sessionEnded(sessionId);
    const sockets = await this.server.local.fetchSockets();
    for (const socket of sockets) if ((socket.data as SocketData).session?.session.id === sessionId) socket.disconnect(true);
    await calls;
  }

  /** Rights are checked at room:join, so when they shrink, whoever may no longer listen stops hearing the room. */
  private async recheckListeners(roomId: string, userId?: string): Promise<void> {
    const sockets = await this.server.local.in(channel(roomId)).fetchSockets();
    await Promise.all(
      sockets.map(async (socket) => {
        const listener = (socket.data as SocketData).session.user.id;
        if (userId && listener !== userId) return;
        const allowed = await this.rooms.require(roomId, listener, "room.view").then(
          () => true,
          () => false,
        );
        if (!allowed) socket.leave(channel(roomId));
      }),
    );
  }

  @SubscribeMessage("room:join")
  async join(@ConnectedSocket() socket: RoomSocket, @MessageBody() roomId: unknown): Promise<Ack<null>> {
    const parsed = RoomCode.safeParse(roomId);
    if (!parsed.success || !socket.data.session) return { ok: false, error: "Unknown room." };
    try {
      const userId = socket.data.session.user.id;
      await this.rooms.require(parsed.data, userId, "room.view");
      await socket.join(channel(parsed.data));
      // Their rights may have gone between the two, when they weren't among the room's listeners yet.
      if (this.live.changedLately(parsed.data, userId)) await this.rooms.require(parsed.data, userId, "room.view");
      this.rooms.opened([parsed.data]);
      return { ok: true, data: null };
    } catch {
      void socket.leave(channel(parsed.data));
      return { ok: false, error: "You don't have access to this room." };
    }
  }

  @SubscribeMessage("room:leave")
  async leave(@ConnectedSocket() socket: RoomSocket, @MessageBody() roomId: unknown) {
    const parsed = RoomCode.safeParse(roomId);
    if (parsed.success) await socket.leave(channel(parsed.data));
  }

  /** Someone joined, asked to, left, or had their role changed: everyone reads the room's people again. */
  peopleChanged(roomId: string): void {
    this.server.to(channel(roomId)).emit("room:people-changed");
  }

  /** A message posted by the server (GitHub activity) to everyone in the room. */
  postToChat(roomId: string, message: ChatMessage): void {
    this.server.to(channel(roomId)).emit("chat:message", message);
  }

  /** An interview in this room changed: everyone reads it again, each seeing what their role may. */
  interviewChanged(roomId: string): void {
    this.server.to(channel(roomId)).emit("interview:changed");
  }

  @SubscribeMessage("chat:send")
  async send(@ConnectedSocket() socket: RoomSocket, @MessageBody() body: unknown): Promise<Ack<ChatMessage>> {
    const input = SendMessageInput.safeParse(body);
    if (!input.success) return { ok: false, error: input.error.issues[0]?.message ?? "Invalid message." };
    const session = socket.data.session;
    if (!session || !socket.rooms.has(channel(input.data.roomId))) return { ok: false, error: "Join the room first." };
    try {
      await this.rooms.require(input.data.roomId, session.user.id, "room.chat");
    } catch {
      return { ok: false, error: "You can't post in this room." };
    }
    const seconds = await this.limit.count(session.user.id);
    if (seconds) return { ok: false, error: tooManyRequests(seconds) };
    const message = await this.messages.create({ ...input.data, userId: session.user.id });
    chatMessages.inc();
    // People mentioned by name hear about it wherever they are.
    void this.notifications.notifyMentions(input.data.roomId, session.user.id, message.body).catch((error) => this.logger.warn(`mentions: ${String(error)}`));
    // Everyone else gets it from the broadcast; the sender from the ack.
    socket.to(channel(input.data.roomId)).emit("chat:message", message);
    void this.chatEvent(input.data.roomId, session.user.id, message).catch((error) => this.logger.warn(`chat event: ${String(error)}`));
    this.watch.chatLater(input.data.roomId, session.user.id, input.data.body);
    this.logger.debug(`chat ${input.data.roomId} ${message.id}`);
    return { ok: true, data: message };
  }

  /**
   * Run a file in the room's sandbox. Output goes to everyone in the room
   * (the run is shared); the ack answers once the run has started, or with
   * the reason it couldn't.
   */
  @SubscribeMessage("run:start")
  async runStart(@ConnectedSocket() socket: RoomSocket, @MessageBody() body: unknown): Promise<Ack<RunInfo>> {
    const input = RunStartInput.safeParse(body);
    if (!input.success) return { ok: false, error: input.error.issues[0]?.message ?? "Invalid request." };
    const { roomId, ...what } = input.data;
    const user = await this.allowed(socket, roomId, "code.run");
    if (!user) return { ok: false, error: "You can't run code in this room." };
    const seconds = await this.limit.count(user.id);
    if (seconds) return { ok: false, error: tooManyRequests(seconds) };

    const room = this.server.to(channel(roomId));
    return new Promise((resolve) => {
      let answered = false;
      const answer = (result: Ack<RunInfo>) => {
        if (!answered) resolve(result);
        answered = true;
      };
      // Notices that arrive before the run has an id are sent right after it starts.
      const early: string[] = [];
      // For automations listening for a Run ending: what ran, and the end of what it printed.
      let started: RunInfo | null = null;
      let printed = "";
      let ended = false;
      /** The runner went away mid-run, and took the program with it: without this the page would show it running for ever. */
      const lost = () => {
        if (!started || ended) return;
        ended = true;
        const durationMs = Math.max(0, Date.now() - Date.parse(started.startedAt));
        room.emit("run:exit", { runId: started.id, code: null, reason: "error", durationMs, message: "The connection to the sandbox was lost, and the run with it. Run it again." } satisfies RunExit);
      };
      void (async () => {
        try {
          for await (const event of this.runner.start(roomId, user, what)) {
            if (event.type === "started") {
              started = event.run;
              room.emit("run:started", event.run);
              for (const data of early.splice(0)) room.emit("run:output", { runId: event.run.id, data });
              answer({ ok: true, data: event.run });
            } else if (event.type === "output") {
              if (event.runId) room.emit("run:output", { runId: event.runId, data: event.data });
              else early.push(event.data);
              printed = (printed + event.data).slice(-16_000);
            } else if (event.type === "exit") {
              ended = true;
              room.emit("run:exit", event.exit);
              void this.usage.add(roomId, user.id, "run", { ms: event.exit.durationMs });
              // What an automation is told about a run is which file it was. A page's code isn't one.
              if (started && !started.block) void queueRoomEvent(this.valkey, runEventOf(roomId, started, event.exit, printed)).catch((error) => this.logger.warn(`run event: ${String(error)}`));
            } else if (event.type === "error") {
              answer({ ok: false, error: event.message });
            }
          }
          lost();
          answer({ ok: false, error: "The run didn't start." });
        } catch (error) {
          if (!(error instanceof RunnerUnavailableError)) this.logger.warn(`run ${roomId}: ${String(error)}`);
          lost();
          answer({ ok: false, error: error instanceof RunnerUnavailableError ? error.message : "The run failed to start." });
        }
      })();
    });
  }

  /** A chat message, for automations listening for one: once, though a retried send returns the same message. */
  private async chatEvent(roomId: string, userId: string, message: ChatMessage): Promise<void> {
    if (!(await this.valkey.set(`automations:chat:${message.id}`, "1", "EX", 3600, "NX"))) return;
    await queueRoomEvent(this.valkey, { room: roomId, event: "chat.message", at: Date.parse(message.createdAt) || Date.now(), by: [userId], data: { id: message.id, text: message.body } });
  }

  @SubscribeMessage("run:stop")
  async runStop(@ConnectedSocket() socket: RoomSocket, @MessageBody() body: unknown): Promise<Ack<null>> {
    const input = RunStopInput.safeParse(body);
    const user = input.success ? await this.allowed(socket, input.data.roomId, "code.run") : null;
    if (!input.success || !user) return { ok: false, error: "You can't stop runs in this room." };
    try {
      await this.runner.stop(input.data.roomId, user);
      return { ok: true, data: null };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "Couldn't stop the run." };
    }
  }

  /**
   * Keystrokes for the running program; the runner only accepts them from
   * whoever started it.
   */
  @SubscribeMessage("run:input")
  runInput(@ConnectedSocket() socket: RoomSocket, @MessageBody() body: unknown): void {
    const input = RunInput.safeParse(body);
    if (!input.success) return;
    const { roomId, runId, data } = input.data;
    this.typed.add(socket.id, data.length, async () => {
      const user = await this.allowedCached(socket, roomId, "code.run");
      if (user) await this.runner.input(roomId, user, runId, data);
    });
  }

  private readonly typed = new TypedInput();
  private readonly permissionCache = new Map<string, { user: { id: string; name: string } | null; until: number }>();

  /** `allowed`, remembered for a few seconds per socket (typing sends many events). */
  private async allowedCached(socket: RoomSocket, roomId: string, action: Parameters<RoomsService["require"]>[2]) {
    const key = `${socket.id}:${roomId}:${action}`;
    const hit = this.permissionCache.get(key);
    if (hit && hit.until > Date.now()) return hit.user;
    const user = await this.allowed(socket, roomId, action);
    this.permissionCache.set(key, { user, until: Date.now() + 10_000 });
    if (this.permissionCache.size > 5000) this.permissionCache.clear();
    return user;
  }

  /** The current (or last) run and its recent output, for someone who just opened the room. */
  @SubscribeMessage("run:snapshot")
  async runSnapshot(@ConnectedSocket() socket: RoomSocket, @MessageBody() roomId: unknown): Promise<Ack<RunSnapshot>> {
    const parsed = RoomCode.safeParse(roomId);
    const user = parsed.success ? await this.allowed(socket, parsed.data, "room.view") : null;
    if (!parsed.success || !user) return { ok: false, error: "Unknown room." };
    try {
      return { ok: true, data: await this.runner.snapshot(parsed.data, user) };
    } catch {
      return { ok: true, data: { run: null, output: "", exit: null } };
    }
  }

  /** The signed-in user if they joined the room's channel and hold the permission. */
  private async allowed(socket: RoomSocket, roomId: string, action: Parameters<RoomsService["require"]>[2]) {
    const session = socket.data.session;
    if (!session || !socket.rooms.has(channel(roomId))) return null;
    try {
      await this.rooms.require(roomId, session.user.id, action);
      return { id: session.user.id, name: session.user.name };
    } catch {
      return null;
    }
  }
}
