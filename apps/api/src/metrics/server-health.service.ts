/** Asks what the API needs whether it's there, for its metrics (docs/alerts.md) and the admin's Health page. */
import { objectStoreFromEnv, type ObjectStore } from "@codechatter/auth/s3";
import { schema, type DbHandle } from "@codechatter/db";
import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { eq } from "drizzle-orm";
import type { Redis } from "ioredis";

import type { Env } from "../config/env.js";
import { DB, ENV, VALKEY } from "../infra/tokens.js";
import { MailService } from "../mail/mail.service.js";
import { bindHealthMetrics, type Dependency, type ServerHealth } from "./metrics.js";

/** Two scrapers at once ask once; a mail server doesn't like being signed in to four times a minute. */
const GOOD_FOR_MS: Record<Dependency, number> = { database: 10_000, valkey: 10_000, files: 60_000, mail: 300_000 };
const PATIENCE_MS = 4_000;

@Injectable()
export class ServerHealthService implements OnModuleInit {
  private readonly asked = new Map<Dependency, { at: number; up: Promise<boolean> }>();
  private readonly store: ObjectStore | null;

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(VALKEY) private readonly redis: Redis,
    @Inject(ENV) env: Env,
    private readonly mail: MailService,
  ) {
    this.store = objectStoreFromEnv(env);
  }

  onModuleInit() {
    bindHealthMetrics(() => this.read());
  }

  async read(): Promise<ServerHealth> {
    const probes: Partial<Record<Dependency, () => Promise<unknown>>> = {
      database: () => this.handle.sql`select 1`,
      valkey: () => this.redis.ping(),
      ...(this.store && { files: () => this.store!.list("health/") }),
      mail: () => this.mail.verify(),
    };
    const found = await Promise.all(Object.entries(probes).map(async ([name, probe]) => [name, await this.ask(name as Dependency, probe)] as const));
    const dependencies = Object.fromEntries(found) as ServerHealth["dependencies"];
    return { dependencies, backupAt: dependencies.database ? await this.backupAt().catch(() => null) : null };
  }

  /** When the last backup finished (infra/backup/backup.sh says so), or null if none ever did. */
  async backupAt(): Promise<Date | null> {
    const { serverState } = schema;
    const [row] = await this.handle.db.select({ at: serverState.at }).from(serverState).where(eq(serverState.key, "backup")).limit(1);
    return row?.at ?? null;
  }

  private ask(name: Dependency, probe: () => Promise<unknown>): Promise<boolean> {
    const last = this.asked.get(name);
    if (last && Date.now() - last.at < GOOD_FOR_MS[name]) return last.up;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("no answer")), PATIENCE_MS);
    });
    const up = Promise.race([Promise.resolve().then(probe), late]).then(() => true, () => false).finally(() => clearTimeout(timer));
    this.asked.set(name, { at: Date.now(), up });
    // Once it's down, the next one asks again: it may be back.
    void up.then((fine) => { if (!fine && this.asked.get(name)?.up === up) this.asked.set(name, { at: Date.now() - GOOD_FOR_MS[name] + 10_000, up }); });
    return up;
  }
}
