import { schema, type DbHandle } from "@codechatter/db";
import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { eq, ne } from "drizzle-orm";

import type { Env } from "../config/env.js";
import { DB, ENV, ROOM_FILES } from "../infra/tokens.js";
import type { RoomFiles } from "../blobs/room-files.js";
import { resealFiles } from "./reseal-files.js";
import { queriesFor, resealed, SEALED_PLACES, type SealedPlace } from "./reseal.js";
import { SecretBox } from "./secret-box.js";

const FIRST_MS = 15_000;
const AGAIN_MS = 24 * 60 * 60 * 1000;
const LOCK = "codechatter reseal";

export type VaultState = { on: boolean; keyId: string | null; since: Date | null; doneAt: Date | null; olderKeys: string[] };

/**
 * Seals with the newest DATA_KEY whatever isn't yet: what was written before there was one, and
 * everything after it's changed. It goes over every sealed column a little at a time soon after the
 * API starts, and once a day, and then over the files in the object store. One API does it, however
 * many there are. Once nothing's left, older keys are forgotten, and can be taken out of DATA_KEY.
 */
@Injectable()
export class ResealService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger("Vault");
  private timers: Array<ReturnType<typeof setTimeout>> = [];
  private stopped = false;
  private working: Promise<unknown> = Promise.resolve();

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(ENV) private readonly env: Env,
    private readonly secrets: SecretBox,
    @Inject(ROOM_FILES) private readonly files: RoomFiles | null,
  ) {}

  onModuleInit(): void {
    if (!this.handle.vault.on) {
      if (this.env.NODE_ENV !== "test") this.logger.warn("DATA_KEY isn't set, so code and chat are kept in the database as they are. Set it before anything that matters is written.");
      return;
    }
    const work = () => {
      this.working = this.run().catch((error: unknown) => this.logger.warn(`Sealing what was written before stopped: ${String(error)}`));
    };
    const first = setTimeout(work, FIRST_MS);
    const daily = setInterval(work, AGAIN_MS);
    first.unref();
    daily.unref();
    this.timers = [first, daily];
  }

  async onModuleDestroy(): Promise<void> {
    this.stopped = true;
    for (const timer of this.timers) clearTimeout(timer);
    await this.working;
  }

  /** How far it is, for Instance admin → Health. */
  async state(): Promise<VaultState> {
    const [keyId = null] = this.handle.vault.ids;
    const rows = await this.handle.db.select().from(schema.dataKeys);
    const mine = rows.find((row) => row.id === keyId);
    return { on: this.handle.vault.on, keyId, since: mine?.firstUsedAt ?? null, doneAt: mine?.doneAt ?? null, olderKeys: rows.filter((row) => row.id !== keyId).map((row) => row.id) };
  }

  /** Over everything, until a pass finds nothing to do. How many it sealed again, and how many it couldn't open. */
  async run(): Promise<{ sealed: number; unreadable: number; done: boolean }> {
    const [id] = this.handle.vault.ids;
    const total = { sealed: 0, unreadable: 0, done: false };
    if (!id) return total;
    // Held by one connection for as long as it takes, and let go if this API stops.
    const lock = await this.handle.sql.reserve();
    try {
      const [{ locked } = { locked: false }] = await lock<Array<{ locked: boolean }>>`select pg_try_advisory_lock(hashtext(${LOCK})) as locked`;
      if (!locked) return total;
      try {
        for (let pass = 0; pass < 3 && !this.stopped; pass++) {
          let sealed = 0;
          let unreadable = 0;
          for (const place of SEALED_PLACES) {
            const did = await this.over(place, id);
            sealed += did.sealed;
            unreadable += did.unreadable;
          }
          total.sealed += sealed;
          total.unreadable = unreadable;
          if (sealed || this.stopped) continue;
          total.done = true;
          break;
        }
        if (total.done && this.files) {
          const [mine] = await this.handle.db.select({ filesDoneAt: schema.dataKeys.filesDoneAt }).from(schema.dataKeys).where(eq(schema.dataKeys.id, id));
          const began = new Date();
          const did = await resealFiles(this.handle.sql, this.files, id, mine?.filesDoneAt ?? null, () => this.stopped, (key, error) => this.logger.warn(`${key} can't be sealed again: ${String(error)}`));
          total.sealed += did.sealed;
          total.unreadable += did.unreadable;
          total.done = did.done;
          // One that can't be opened is looked at again next time, as nothing is known of it.
          if (did.done && !did.unreadable) await this.handle.db.update(schema.dataKeys).set({ filesDoneAt: began }).where(eq(schema.dataKeys.id, id));
        }
        if (total.done) {
          await this.handle.db.update(schema.dataKeys).set({ doneAt: new Date() }).where(eq(schema.dataKeys.id, id));
          await this.handle.db.delete(schema.dataKeys).where(ne(schema.dataKeys.id, id));
        }
      } finally {
        await lock`select pg_advisory_unlock(hashtext(${LOCK}))`;
      }
    } finally {
      lock.release();
    }
    if (total.sealed) this.logger.log(`Sealed ${total.sealed} things with the DATA_KEY ${id}${total.done ? ". Everything is under it now." : "."}`);
    if (total.unreadable) this.logger.warn(`${total.unreadable} things can't be opened with any key this server has. They stay as they are.`);
    return total;
  }

  /** One column, a batch at a time in the order of its key. A row that changes meanwhile is left for the next pass. */
  private async over(place: SealedPlace, id: string): Promise<{ sealed: number; unreadable: number }> {
    const { sql, vault } = this.handle;
    const q = queriesFor(place);
    const did = { sealed: 0, unreadable: 0 };
    let after: string[] = [];
    while (!this.stopped) {
      const rows = (await sql.unsafe(after.length ? q.next : q.first, [...(q.takesId ? [id] : []), ...after])) as unknown as Array<Record<string, unknown>>;
      const writes: string[][] = [];
      for (const row of rows) {
        const key = place.key.map((_, i) => String(row[`key${i}`]));
        const again = resealed(place, { value: row.value, owner: String(row.owner) }, vault, this.secrets);
        if (again.unreadable) {
          did.unreadable += again.unreadable;
          this.logger.warn(`${again.unreadable} in ${place.table}.${place.column} (${key.join(" ")}) can't be opened.`);
        }
        if (again.next === null) continue;
        writes.push([forWriting(place, again.next), ...key, forWriting(place, row.value)]);
      }
      // Together, so a page costs one write to disk rather than one for each row.
      if (writes.length) {
        const written = await sql.begin((tx) => Promise.all(writes.map((values) => tx.unsafe(q.write, values, { prepare: true }))));
        did.sealed += written.reduce((sum, one) => sum + one.count, 0);
      }
      if (rows.length < q.batch) break;
      after = place.key.map((_, i) => String(rows.at(-1)![`key${i}`]));
    }
    return did;
  }
}

/** Settings and payloads are read as objects, and compared and written as JSON. */
const forWriting = (place: SealedPlace, value: unknown) => (place.as === "settings" || place.as === "payload" ? JSON.stringify(value) : (value as string | Uint8Array)) as string;
