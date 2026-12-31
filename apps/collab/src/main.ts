import { createAuth, createOriginPolicy } from "@codechatter/auth";
import { createDb, useDataKey } from "@codechatter/db";
import { Redis as RedisExtension } from "@hocuspocus/extension-redis";
import { Server } from "@hocuspocus/server";
import { randomUUID } from "node:crypto";
import { Redis } from "ioredis";

import { loadEnv } from "./env.js";
import { accessExtension } from "./extensions/access.js";
import { automationEventsExtension } from "./extensions/automation-events.js";
import { checkpointsExtension } from "./extensions/checkpoints.js";
import { deletedFilesExtension } from "./extensions/deleted-files.js";
import { LARGEST_MESSAGE, limitsExtension } from "./extensions/limits.js";
import { lineStoryExtension } from "./extensions/line-story.js";
import { metricsExtension } from "./extensions/metrics.js";
import { mockServerExtension } from "./extensions/mock-server.js";
import { persistenceExtension } from "./extensions/persistence.js";
import { revocationExtension } from "./extensions/revocation.js";
import { pagePublishingExtension } from "./extensions/page-publishing.js";
import { publishedExtension } from "./extensions/published.js";
import { takeOutExtension } from "./extensions/take-out.js";

/**
 * Real-time document server (Hocuspocus 4). Runs as N instances behind Caddy
 * at /collab; the Redis extension on Valkey keeps replicas in sync (ADR 0005).
 */
const env = loadEnv();
const instance = `collab-${randomUUID().slice(0, 8)}`;
const handle = createDb(env.DATABASE_URL, { max: 10, dataKey: env.DATA_KEY });
await useDataKey(handle, env.NODE_ENV === "production");
const redis = new Redis(env.VALKEY_URL, { maxRetriesPerRequest: 3 });

// Collab only reads sessions; it never sends mail.
const noMail = {
  sendVerificationEmail: async () => {},
  sendPasswordResetEmail: async () => {},
  sendOrgInvitationEmail: async () => {},
};
// LAN devices are trusted in development only (packages/auth/src/origins.ts).
const origins = createOriginPolicy({
  appUrl: env.APP_URL,
  extraOrigins: env.EXTRA_ORIGINS,
  allowPrivateNetwork: env.NODE_ENV !== "production",
});
const auth = createAuth({
  db: handle.db,
  redis,
  mail: noMail,
  appUrl: env.APP_URL,
  secret: env.BETTER_AUTH_SECRET,
  production: env.NODE_ENV === "production",
  origins,
});

const server = new Server({
  name: instance,
  port: env.COLLAB_PORT,
  address: "0.0.0.0",
  quiet: true,
  debounce: 1000,
  maxDebounce: 5000,
  websocketOptions: { maxPayload: LARGEST_MESSAGE },
  extensions: [
    metricsExtension(env),
    new RedisExtension({ createClient: () => new Redis(env.VALKEY_URL) }),
    revocationExtension(env.VALKEY_URL),
    accessExtension({ auth, db: handle.db, origins, serviceSecret: env.SERVICE_SECRET }),
    limitsExtension(),
    persistenceExtension(handle, instance),
    checkpointsExtension(handle),
    deletedFilesExtension(),
    lineStoryExtension(handle),
    automationEventsExtension(redis),
    pagePublishingExtension(redis),
    takeOutExtension(handle, env.SERVICE_SECRET),
    publishedExtension(handle, env.SERVICE_SECRET),
    mockServerExtension(handle, env.SERVICE_SECRET, redis),
  ],
});

await server.listen();
// One connection's or one room's stray failure must not close everyone's: say what it was and carry on.
process.on("unhandledRejection", (reason) => console.error("[collab] unhandled rejection", reason));
process.on("uncaughtException", (error) => console.error("[collab] uncaught exception", error));
console.log(`[collab] ${instance} listening on :${env.COLLAB_PORT}`);

async function shutdown() {
  await server.destroy();
  await Promise.allSettled([handle.close(), redis.quit()]);
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
