/** A PostgreSQL with every migration, and a Valkey, for the tests that would prove nothing on a stand-in (*.container.test.ts). Only tests use this. */
import { createDb, schema, type DbHandle } from "@codechatter/db";
import { PostgreSqlContainer } from "@testcontainers/postgresql";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { Redis } from "ioredis";
import { randomBytes, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { GenericContainer } from "testcontainers";

export type Services = { handle: DbHandle; redis: Redis; stop(): Promise<void> };

/** The same images as the app's (infra/compose.yaml). */
export async function startServices(): Promise<Services> {
  const [postgres, valkey] = await Promise.all([
    new PostgreSqlContainer("postgres:18-alpine").start(),
    new GenericContainer("valkey/valkey:9-alpine").withExposedPorts(6379).start(),
  ]);
  const handle = createDb(postgres.getConnectionUri(), { max: 20, dataKey: randomBytes(32).toString("hex") });
  await migrate(handle.db, { migrationsFolder: fileURLToPath(new URL("../../../../packages/db/drizzle", import.meta.url)) });
  const redis = new Redis(valkey.getMappedPort(6379), valkey.getHost());
  return {
    handle,
    redis,
    stop: async () => {
      redis.disconnect();
      await handle.close();
      await Promise.all([postgres.stop(), valkey.stop()]);
    },
  };
}

/** Someone, their organisation and a room in it. */
export async function person({ db }: DbHandle, name = "Ada"): Promise<{ user: { id: string; name: string; email: string }; orgId: string; roomId: string }> {
  const id = randomUUID();
  const user = { id, name, email: `${id}@example.com` };
  await db.insert(schema.user).values(user);
  const orgId = randomUUID();
  await db.insert(schema.organization).values({ id: orgId, name, slug: orgId, createdAt: new Date() });
  return { user, orgId, roomId: await room({ db } as DbHandle, orgId, id) };
}

export async function room({ db }: Pick<DbHandle, "db">, orgId: string, createdBy: string): Promise<string> {
  const id = randomBytes(3).toString("hex").toUpperCase();
  await db.insert(schema.rooms).values({ id, orgId, name: "A room", createdBy });
  return id;
}
