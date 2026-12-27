import type { DbHandle } from "./client.js";
import { dataKeys } from "./schema/index.js";
import { VaultError, type Vault } from "./vault.js";

export type DataKeyRow = { id: string; firstUsedAt: Date };

/**
 * Why a server mustn't start with the keys it has, or null. Starting without a key that something is
 * sealed with would lose nothing, but rooms wouldn't open, and new ones would be sealed with another
 * key: better to say so at once.
 */
export function dataKeyProblem(vault: Pick<Vault, "on" | "ids">, used: DataKeyRow[], production: boolean): string | null {
  const missing = used.filter((row) => !vault.ids.includes(row.id));
  if (missing.length) {
    const which = missing.map((row) => `${row.id} (first used ${row.firstUsedAt.toISOString().slice(0, 10)})`).join(", ");
    return vault.on
      ? `This database has code and keys sealed with another DATA_KEY: ${which}. Add that key after the new one, DATA_KEY=new,old, and leave it there until Instance admin → Health says everything uses the new one.`
      : `This database's code and keys are sealed, and DATA_KEY isn't set. Set it to the key with the id ${which}.`;
  }
  if (!vault.on && production) return "DATA_KEY isn't set. It encrypts the code and keys in the database. Make one with: openssl rand -hex 32";
  return null;
}

/** At start: refuse with the wrong keys, and note the one things are sealed with from now on. */
export async function useDataKey(handle: DbHandle, production: boolean): Promise<void> {
  const problem = dataKeyProblem(handle.vault, await handle.db.select({ id: dataKeys.id, firstUsedAt: dataKeys.firstUsedAt }).from(dataKeys), production);
  if (problem) throw new VaultError(problem);
  const [id] = handle.vault.ids;
  if (id) await handle.db.insert(dataKeys).values({ id }).onConflictDoNothing();
}
