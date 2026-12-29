import { createAuth, createOriginPolicy, createScim, type Auth, type OriginPolicy, type Scim } from "@codechatter/auth";
import { SESSION_ENDED_CHANNEL } from "@codechatter/contracts";
import { objectStoreFromEnv } from "@codechatter/auth/s3";
import { createDb, type DbHandle } from "@codechatter/db";
import { Global, Inject, Module, type OnApplicationShutdown } from "@nestjs/common";
import { Redis } from "ioredis";

import { RoomFiles } from "../blobs/room-files.js";
import { UnusedMarks } from "../blobs/unused-marks.js";
import { ResealService } from "../vault/reseal.service.js";
import { SecretBox } from "../vault/secret-box.js";

import { privateHosts } from "../ai/internet-fetch.js";
import { loadEnv, type Env } from "../config/env.js";
import { AuthEvents } from "../auth/auth-events.js";
import { InvitationLimit } from "../mail/invitation-limit.js";
import { MailService } from "../mail/mail.service.js";
import { ServerHealthService } from "../metrics/server-health.service.js";
import { PreviewHosts } from "../preview/preview-proxy.js";
import { AUTH, DB, ENV, ORIGINS, PREVIEW_HOSTS, ROOM_FILES, SCIM, VALKEY } from "./tokens.js";

async function sessionEnded(redis: Redis, sessionId: string): Promise<void> {
  await redis.publish(SESSION_ENDED_CHANNEL, sessionId).catch((error: unknown) => console.warn(`session ended: ${String(error)}`));
}

@Global()
@Module({
  providers: [
    { provide: ENV, useFactory: () => loadEnv() },
    { provide: DB, inject: [ENV], useFactory: (env: Env) => createDb(env.DATABASE_URL, { dataKey: env.DATA_KEY }) },
    ResealService,
    { provide: SecretBox, inject: [DB, ENV], useFactory: (db: DbHandle, env: Env) => new SecretBox(db.vault, env.BETTER_AUTH_SECRET) },
    {
      provide: VALKEY,
      inject: [ENV],
      useFactory: (env: Env) => new Redis(env.VALKEY_URL, { maxRetriesPerRequest: 3 }),
    },
    MailService,
    InvitationLimit,
    ServerHealthService,
    AuthEvents,
    { provide: PREVIEW_HOSTS, inject: [ENV], useFactory: (env: Env) => new PreviewHosts(env.PREVIEW_ORIGIN) },
    {
      provide: ROOM_FILES,
      inject: [ENV, DB, VALKEY],
      useFactory: (env: Env, db: DbHandle, redis: Redis): RoomFiles | null => {
        const store = objectStoreFromEnv(env);
        return store && new RoomFiles(store, db.vault, new UnusedMarks(redis));
      },
    },
    {
      provide: ORIGINS,
      inject: [ENV],
      // LAN devices are trusted in development only (see packages/auth/src/origins.ts).
      useFactory: (env: Env): OriginPolicy =>
        createOriginPolicy({ appUrl: env.APP_URL, extraOrigins: env.EXTRA_ORIGINS, allowPrivateNetwork: env.NODE_ENV !== "production" }),
    },
    {
      provide: AUTH,
      inject: [ENV, DB, VALKEY, MailService, ORIGINS, SecretBox, AuthEvents, InvitationLimit],
      useFactory: (env: Env, db: DbHandle, redis: Redis, mail: MailService, origins: OriginPolicy, secrets: SecretBox, events: AuthEvents, invitations: InvitationLimit): Auth =>
        createAuth({
          db: db.db,
          redis,
          mail,
          appUrl: env.APP_URL,
          secret: env.BETTER_AUTH_SECRET,
          production: env.NODE_ENV === "production",
          origins,
          // Sockets check once, when they connect. Better to leave one open than to fail a sign-out.
          onSessionEnded: (sessionId) => sessionEnded(redis, sessionId),
          onLeft: (left) => events.left(left),
          onMemberRemoved: (input) => events.removed(input),
          onAccount: (event) => events.account(event),
          mayInvite: (person) => invitations.refusal(person),
          oauth: {
            ...(env.GOOGLE_CLIENT_ID && {
              google: { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET },
            }),
            ...(env.GITHUB_CLIENT_ID && {
              github: { clientId: env.GITHUB_CLIENT_ID, clientSecret: env.GITHUB_CLIENT_SECRET },
            }),
          },
          sso: {
            openSecret: (orgId, sealed) => secrets.open("org-sso", orgId, sealed),
            privateHosts: privateHosts(env.SSO_PRIVATE_HOSTS),
            onConnected: (input) => events.connected(input),
          },
        }),
    },
    {
      provide: SCIM,
      inject: [ENV, DB, VALKEY, AuthEvents],
      useFactory: (env: Env, db: DbHandle, redis: Redis, events: AuthEvents): Scim =>
        createScim({
          db: db.db,
          redis,
          appUrl: env.APP_URL,
          secret: env.BETTER_AUTH_SECRET,
          onSessionEnded: (sessionId) => sessionEnded(redis, sessionId),
          onLeft: (left) => events.left(left),
          onChanged: (change) => events.directory(change),
        }),
    },
  ],
  exports: [ENV, DB, SecretBox, ResealService, VALKEY, AUTH, SCIM, ORIGINS, PREVIEW_HOSTS, ROOM_FILES, MailService, InvitationLimit, ServerHealthService, AuthEvents],
})
export class InfraModule implements OnApplicationShutdown {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    @Inject(VALKEY) private readonly redis: Redis,
  ) {}

  async onApplicationShutdown() {
    await Promise.allSettled([this.db.close(), this.redis.quit()]);
  }
}
