import { sql, type SQL } from "drizzle-orm";
import { customType, type AnyPgColumn } from "drizzle-orm/pg-core";

import type { SealedBytes, SealedKind, SealedText } from "./vault.js";

/** `bytea` that holds only what the vault sealed (vault.ts): `handle.vault.sealBytes(kind, of, bytes)`. */
export const sealedBytes = <K extends SealedKind>() =>
  customType<{ data: SealedBytes<K>; driverData: Buffer }>({
    dataType: () => "bytea",
    toDriver: (value) => Buffer.from(value as unknown as Uint8Array),
    fromDriver: (value) => new Uint8Array(value) as unknown as SealedBytes<K>,
  })();

/** `text` that holds only what the vault sealed: `handle.vault.sealText(kind, of, text)`. */
export const sealedText = <K extends SealedKind>() =>
  customType<{ data: SealedText<K>; driverData: string }>({
    dataType: () => "text",
    toDriver: (value) => value as unknown as string,
    fromDriver: (value) => value as unknown as SealedText<K>,
  })();

const isSealed = (column: AnyPgColumn): SQL => sql`substring(${column} from 1 for 4) = '\\x00004343'::bytea`;

/** How long a column's bytes were before they were sealed, for a query: the size on disk says less, as they're compressed first. */
export const plainLength = (column: AnyPgColumn): SQL<number> =>
  sql<number>`(case when ${isSealed(column)} then ('x' || encode(substring(${column} from 10 for 4), 'hex'))::bit(32)::int else octet_length(${column}) end)`;
