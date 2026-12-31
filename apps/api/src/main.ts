import "reflect-metadata";

import type { Auth, OriginPolicy } from "@codechatter/auth";
import { NestFactory } from "@nestjs/core";
import { json, raw, text, urlencoded, type Request } from "express";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { RoomCode } from "@codechatter/contracts";
import { useDataKey, type DbHandle } from "@codechatter/db";
import { toNodeHandler } from "better-auth/node";
import { Logger } from "nestjs-pino";

import { AppModule } from "./app.module.js";
import { addressLimit } from "./common/api-limits.js";
import { largeBodies, ourService, signedIn } from "./common/large-bodies.js";
import { CollabClient } from "./collab/collab.client.js";
import type { Env } from "./config/env.js";
import { SourceControlService } from "./github/source-control.service.js";
import { attachRequestSocket, REQUEST_SOCKET_PATH } from "./http-studio/socket.proxy.js";
import { HttpStudioService } from "./http-studio/http-studio.service.js";
import { AUTH, DB, ENV, ORIGINS, PREVIEW_HOSTS, VALKEY } from "./infra/tokens.js";
import { httpMetrics, metricsHandler } from "./metrics/metrics.js";
import { MOCK_ROUTE, mockServer } from "./mock-server/mock-server.js";
import { previewProxy, type PreviewHosts } from "./preview/preview-proxy.js";
import { PublishedService } from "./published/published.service.js";
import { attachDebugProxy } from "./realtime/debug.proxy.js";
import { LiveSockets } from "./realtime/live-sockets.js";
import { attachLspProxy } from "./realtime/lsp.proxy.js";
import { attachTerminalProxy } from "./realtime/terminal.proxy.js";
import { guardUpgrades } from "./realtime/upgrades.js";
import { ValkeyIoAdapter } from "./realtime/valkey-io.adapter.js";
import { RoomsService } from "./rooms/rooms.service.js";
import { RunnerClient } from "./runner/runner.client.js";

// Better Auth must read the raw request body, so Nest's parser is disabled
// and re-enabled only after the auth handler is mounted.
const app = await NestFactory.create<NestExpressApplication>(AppModule, { bodyParser: false, bufferLogs: true });
app.useLogger(app.get(Logger));
app.enableShutdownHooks();

const env = app.get<Env>(ENV);
// Before anything is served: with the wrong key, rooms wouldn't open.
await useDataKey(app.get<DbHandle>(DB), env.NODE_ENV === "production");
const live = app.get(LiveSockets);
const express = app.getHttpAdapter().getInstance();

// Caddy is the single ingress hop; trust exactly one proxy for req.ip.
express.set("trust proxy", 1);
express.disable("x-powered-by");
// Direct service port only: outside Nest's /api prefix, guards and preview proxy.
express.all("/metrics", metricsHandler(env));
express.use(httpMetrics);
// Preview hosts (p3000-room.preview…) are answered before anything else: they
// are a separate origin and never reach the app's routes.
const preview = previewProxy({
  env,
  hosts: app.get<PreviewHosts>(PREVIEW_HOSTS),
  rooms: app.get(RoomsService),
  runner: app.get(RunnerClient),
  redis: app.get(VALKEY),
  db: app.get<DbHandle>(DB).db,
  live,
});
express.use(preview.http);
// The edge says this too (infra/caddy/Caddyfile). An answer is what it says it is, whatever stands in front of the API.
express.use("/api", (_request, response, next) => {
  response.setHeader("X-Content-Type-Options", "nosniff");
  next();
});
express.use(addressLimit(app.get(VALKEY), env.API_ADDRESS_RATE_LIMIT));
// Any method, and whatever body comes isn't read: so before the parsers, and outside Nest's routes.
express.all(MOCK_ROUTE, mockServer({ redis: app.get(VALKEY), collab: app.get(CollabClient), published: app.get(PublishedService) }));
express.all("/api/auth/{*splat}", toNodeHandler(app.get<Auth>(AUTH)));

// GitHub's webhook deliveries are checked against their exact bytes, and only then taken for JSON (github/webhook.controller.ts). A large one is
// read for a room that has a webhook.
const delivery = (limit: string) => raw({ type: "application/json", limit });
const hasWebhook = async (request: Request) => {
  const room = RoomCode.safeParse(request.params.roomId);
  return room.success && (await app.get(SourceControlService).webhookTarget(room.data)) ? room.data : null;
};
express.use("/api/github/webhooks/:roomId", largeBodies(hasWebhook, delivery("5mb"), { atOnce: 10 }), delivery("1mb"));
const keepRawBody = (req: unknown, _res: unknown, raw: Buffer) => void ((req as { rawBody: Buffer }).rawBody = raw);
// A call to an automation's webhook: JSON, a form or plain text, as the services that call webhooks send them (automations/automation-hooks.controller.ts).
express.use(
  "/api/hooks/automations",
  // The body as it came is kept too: a signature is checked against it.
  json({ limit: "1mb", verify: keepRawBody }),
  urlencoded({ extended: false, limit: "1mb", verify: keepRawBody }),
  text({ type: ["text/*", "application/xml"], limit: "1mb", verify: keepRawBody }),
);
// What a company's directory sends (scim/scim.controller.ts): JSON, by the protocol's own name for it too.
express.use("/api/scim/v2", json({ limit: "2mb", type: ["application/json", "application/scim+json"] }));
const large = (limit: string) => largeBodies(signedIn(app.get<Auth>(AUTH)), json({ limit }));
// A commit carries the room's changed files, up to what an import takes; everything else stays at 1 MB.
express.use("/api/rooms/:roomId/repo/commit", large("30mb"));
express.use("/api/rooms/:roomId/repo/publish", large("30mb"));
// A sitting's code, and stills from its recording.
express.use("/api/interviews/:id/ai-review", large("20mb"));
// Code in a sandbox calling the AI: messages can hold images, and embeddings long lists of text.
express.use("/api/internal/ai-gateway", largeBodies(ourService(env.SERVICE_SECRET), json({ limit: "6mb" }), { atOnce: 20 }));
// A prompt's test cases, with long values.
express.use("/api/rooms/:roomId/evals", large("8mb"));
// A table of results, to work out its numbers.
express.use("/api/rooms/:roomId/data/summary", large("12mb"));
app.useBodyParser("json", { limit: "1mb" });
app.useWebSocketAdapter(new ValkeyIoAdapter(app, env.VALKEY_URL));
app.setGlobalPrefix("api");
// First of all: what keeps a WebSocket request from being able to end the process.
const SOCKETS = new Set(["/ws/terminal", "/ws/lsp", "/ws/debug", REQUEST_SOCKET_PATH]);
guardUpgrades(app.getHttpServer(), (req, url) => SOCKETS.has(url.pathname) || req.url!.startsWith("/socket.io/") || app.get<PreviewHosts>(PREVIEW_HOSTS).parse(req.headers.host) !== null);
preview.attach(app.getHttpServer());
// Browser terminals (/ws/terminal) share the HTTP server with Socket.IO.
attachTerminalProxy(app.getHttpServer(), {
  auth: app.get<Auth>(AUTH),
  origins: app.get<OriginPolicy>(ORIGINS),
  rooms: app.get(RoomsService),
  runner: app.get(RunnerClient),
  live,
});
attachLspProxy(app.getHttpServer(), {
  auth: app.get<Auth>(AUTH),
  origins: app.get<OriginPolicy>(ORIGINS),
  rooms: app.get(RoomsService),
  runner: app.get(RunnerClient),
  live,
});
attachDebugProxy(app.getHttpServer(), {
  auth: app.get<Auth>(AUTH),
  origins: app.get<OriginPolicy>(ORIGINS),
  rooms: app.get(RoomsService),
  runner: app.get(RunnerClient),
  live,
});
// API Studio's WebSocket requests (/ws/request).
attachRequestSocket(app.getHttpServer(), {
  auth: app.get<Auth>(AUTH),
  origins: app.get<OriginPolicy>(ORIGINS),
  rooms: app.get(RoomsService),
  studio: app.get(HttpStudioService),
  live,
});

// One request's or one room's stray failure must not close everyone's: say what it was and carry on, as the runner and collab do.
process.on("unhandledRejection", (reason) => app.get(Logger).error("unhandled rejection", reason instanceof Error ? reason.stack : String(reason)));
process.on("uncaughtException", (error) => app.get(Logger).error("uncaught exception", error?.stack ?? String(error)));

await app.listen(env.API_PORT);
app.get(Logger).log(`API listening on :${env.API_PORT} (public origin ${env.APP_URL})`);
