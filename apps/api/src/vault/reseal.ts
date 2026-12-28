import { VaultError, type SealedBytes, type SealedKind, type SealedText, type Vault } from "@codechatter/db";

import { CONNECTIONS, type StoredConnection } from "../automations/connections.js";
import { TRIGGERS, VARIABLES } from "../automations/connections-vault.js";
import type { SecretBox, SecretKind } from "./secret-box.js";

/** Where sealed things are, for going over all of them. `owner` is the column that says whose key it is (vault.ts). */
export type SealedPlace =
  | { table: string; key: string[]; column: string; owner: string; kind: SealedKind; as: "bytes" }
  | { table: string; key: string[]; column: string; owner: string; kind: SealedKind; as: "text"; secret?: boolean }
  | { table: string; key: string[]; column: string; owner: string; kind: SealedKind; as: "json" }
  | { table: string; key: string[]; column: string; owner: string; as: "settings" }
  | { table: string; key: string[]; column: string; owner: string; kind: "notification"; as: "payload" };

/** Every sealed column. reseal.test.ts checks it against the schema, so a new one can't be left out. */
export const SEALED_PLACES: SealedPlace[] = [
  { table: "org_ai", key: ["org_id"], column: "key_sealed", owner: "org_id", kind: "org-ai", as: "text", secret: true },
  { table: "org_sso", key: ["org_id"], column: "client_secret_sealed", owner: "org_id", kind: "org-sso", as: "text", secret: true },
  { table: "webhooks", key: ["id"], column: "secret_sealed", owner: "org_id", kind: "webhook", as: "text", secret: true },
  { table: "webhooks", key: ["id"], column: "header_sealed", owner: "org_id", kind: "webhook-header", as: "text", secret: true },
  { table: "webhooks", key: ["id"], column: "url", owner: "org_id", kind: "webhook-url", as: "text" },
  { table: "github_tokens", key: ["user_id"], column: "sealed", owner: "user_id", kind: "github-token", as: "text", secret: true },
  { table: "room_repos", key: ["room_id"], column: "webhook_secret", owner: "room_id", kind: "github-webhook", as: "text", secret: true },
  { table: "rooms", key: ["id"], column: "settings", owner: "id", as: "settings" },
  { table: "room_repos", key: ["room_id"], column: "files", owner: "room_id", kind: "repository", as: "bytes" },
  { table: "doc_snapshots", key: ["doc_name"], column: "state", owner: "doc_name", kind: "doc", as: "bytes" },
  { table: "doc_updates", key: ["doc_name", "seq"], column: "update", owner: "doc_name", kind: "doc", as: "bytes" },
  { table: "checkpoints", key: ["id"], column: "state", owner: "room_id", kind: "checkpoint", as: "bytes" },
  { table: "messages", key: ["id"], column: "body", owner: "room_id", kind: "chat", as: "text" },
  { table: "notifications", key: ["id"], column: "payload", owner: "user_id", kind: "notification", as: "payload" },
  { table: "ai_traces", key: ["id"], column: "error", owner: "room_id", kind: "trace", as: "text" },
  { table: "ai_traces", key: ["id"], column: "output", owner: "room_id", kind: "trace", as: "text" },
  { table: "ai_traces", key: ["id"], column: "input", owner: "room_id", kind: "trace", as: "json" },
  ...(["prompt", "model_answer"] as const).map((column): SealedPlace => ({ table: "interview_questions", key: ["id"], column, owner: "org_id", kind: "question", as: "text" })),
  ...(["choices", "starter_files", "tests", "rubric"] as const).map((column): SealedPlace => ({ table: "interview_questions", key: ["id"], column, owner: "org_id", kind: "question", as: "json" })),
  ...(["question", "paper", "ai_review"] as const).map((column): SealedPlace => ({ table: "interviews", key: ["id"], column, owner: "room_id", kind: "interview", as: "json" })),
  { table: "interview_answers", key: ["interview_id", "question_id"], column: "choice_ids", owner: "interview_id", kind: "answer", as: "json" },
  { table: "interview_answers", key: ["interview_id", "question_id"], column: "text", owner: "interview_id", kind: "answer", as: "text" },
  { table: "interview_runs", key: ["id"], column: "results", owner: "interview_id", kind: "interview-run", as: "json" },
  { table: "interview_runs", key: ["id"], column: "compile_error", owner: "interview_id", kind: "interview-run", as: "text" },
  { table: "interview_scorecards", key: ["id"], column: "scores", owner: "interview_id", kind: "scorecard", as: "json" },
  { table: "interview_scorecards", key: ["id"], column: "notes", owner: "interview_id", kind: "scorecard", as: "text" },
];

/** The room settings that have secrets in them. */
export const SECRET_SETTINGS = [CONNECTIONS, VARIABLES, TRIGGERS];

/**
 * The queries that go over a place: the first page of what isn't under this key yet, the page after
 * a key, and writing one back if nobody has changed it since. Names are this file's own, never input.
 */
export function queriesFor(place: SealedPlace): { first: string; next: string; write: string; takesId: boolean; batch: number } {
  const c = `"${place.column}"`;
  // JSON is compared as text, as it's read.
  const read = place.as === "json" ? `(case when jsonb_typeof(${c}) = 'string' then ${c} #>> '{}' else ${c}::text end)` : c;
  const waiting = {
    bytes: `(substring(${c} from 1 for 4) <> '\\x00004343'::bytea or substring(${c} from 6 for 4) <> decode($1::text, 'hex'))`,
    text: `${c} not like 'cc1:' || $1::text || ':%'`,
    json: `${read} not like 'cc1:' || $1::text || ':%'`,
    settings: `${c} ?| array[${SECRET_SETTINGS.map((name) => `'${name}'`).join(", ")}]`,
    payload: `${c} ->> 'excerpt' not like 'cc1:' || $1::text || ':%'`,
  }[place.as];
  const takesId = place.as !== "settings";
  const keys = place.key.map((name) => `"${name}"`);
  const types = place.key.map((name) => (name === "seq" ? "bigint" : (name === "id" && place.table !== "rooms") || name === "interview_id" ? "uuid" : "text"));
  // An edit is a few bytes, a checkpoint can be megabytes.
  const batch = place.as !== "bytes" || place.table === "doc_updates" ? 500 : 10;
  const page = (more: string) =>
    `select ${keys.map((key, i) => `${key}::text as "key${i}"`).join(", ")}, "${place.owner}" as "owner", ${read} as "value" from "${place.table}" where ${waiting}${more} order by ${keys.join(", ")} limit ${batch}`;
  const at = takesId ? 2 : 1;
  const [set, same] = {
    bytes: ["$1::bytea", (n: number) => `${c} = $${n}::bytea`],
    text: ["$1::text", (n: number) => `${c} = $${n}::text`],
    json: ["to_jsonb($1::text)", (n: number) => `${read} = $${n}::text`],
    settings: ["$1::text::jsonb", (n: number) => `${c} = $${n}::text::jsonb`],
    payload: ["$1::text::jsonb", (n: number) => `${c} = $${n}::text::jsonb`],
  }[place.as] as [string, (n: number) => string];
  return {
    first: page(""),
    next: page(` and (${keys.join(", ")}) > (${types.map((type, i) => `$${at + i}::text::${type}`).join(", ")})`),
    write: `update "${place.table}" set ${c} = ${set} where ${keys.map((key, i) => `${key} = $${i + 2}::text::${types[i]}`).join(" and ")} and ${same(keys.length + 2)}`,
    takesId,
    batch,
  };
}

type Stored = { value: unknown; owner: string };

/** The value under the newest key; null when it already is, or can't be opened. */
type Resealed = { next: unknown; unreadable: number };

export function resealed(place: SealedPlace, row: Stored, vault: Vault, secrets: SecretBox): Resealed {
  if (place.as === "settings") return resealedSettings(row.owner, row.value, vault, secrets);
  try {
    if (place.as === "bytes") return { next: vault.sealBytes(place.kind, row.owner, vault.openBytes(place.kind, row.owner, row.value as SealedBytes<SealedKind>)), unreadable: 0 };
    if (place.as === "payload") {
      const payload = row.value as { excerpt: SealedText<"notification"> };
      return { next: { ...payload, excerpt: vault.sealText(place.kind, row.owner, vault.openText(place.kind, row.owner, payload.excerpt)) }, unreadable: 0 };
    }
    const text = place.as === "text" && place.secret ? secrets.open(place.kind as SecretKind, row.owner, row.value as string) : vault.openText(place.kind, row.owner, row.value as SealedText<SealedKind>);
    return text === null ? { next: null, unreadable: 1 } : { next: vault.sealText(place.kind, row.owner, text), unreadable: 0 };
  } catch (error) {
    if (error instanceof VaultError) return { next: null, unreadable: 1 };
    throw error;
  }
}

type Trigger = { tokenSealed?: string; auth?: { kind: string; secretSealed?: string } };

/** A room's connections, variables and webhook triggers under the newest key. One that can't be opened stays as it is. */
export function resealedSettings(roomId: string, settings: unknown, vault: Vault, secrets: SecretBox): Resealed {
  const current = `cc1:${vault.ids[0]}:`;
  let changed = false;
  let unreadable = 0;
  const again = (kind: "connection" | "variable" | "trigger", sealed: string): string => {
    if (sealed.startsWith(current)) return sealed;
    const opened = secrets.open(kind, roomId, sealed);
    if (opened === null) {
      unreadable++;
      return sealed;
    }
    changed = true;
    return secrets.seal(kind, roomId, opened) as unknown as string;
  };
  const each = <T extends object>(value: unknown, work: (entry: T) => T) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value as Record<string, T | null>).map(([name, entry]) => [name, entry && typeof entry === "object" ? work(entry) : entry]))
      : value;
  const all = settings as Record<string, unknown>;
  const next: Record<string, unknown> = { ...all };
  if (CONNECTIONS in all) next[CONNECTIONS] = each<StoredConnection>(all[CONNECTIONS], (entry) => (typeof entry.sealed === "string" ? { ...entry, sealed: again("connection", entry.sealed) } : entry));
  if (VARIABLES in all) next[VARIABLES] = each<{ value?: string }>(all[VARIABLES], (entry) => (typeof entry.value === "string" ? { ...entry, value: again("variable", entry.value) } : entry));
  if (TRIGGERS in all)
    next[TRIGGERS] = each<Trigger>(all[TRIGGERS], (entry) => ({
      ...entry,
      ...(typeof entry.tokenSealed === "string" && { tokenSealed: again("trigger", entry.tokenSealed) }),
      ...(typeof entry.auth?.secretSealed === "string" && { auth: { ...entry.auth, secretSealed: again("trigger", entry.auth.secretSealed) } }),
    }));
  return { next: changed ? next : null, unreadable };
}
