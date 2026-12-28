import type { SealedText, Vault } from "@codechatter/db";

import { openToken, sealToken } from "./token-box.js";

/** What the server keeps for people, and what each was sealed for before there was a vault. */
const EARLIER = {
  "org-ai": "org-ai-key v1",
  "org-sso": undefined,
  connection: "automation-connection v1",
  variable: "automation-variable v1",
  trigger: undefined,
  "github-webhook": undefined,
  "github-token": undefined,
  webhook: undefined,
  "webhook-header": undefined,
} as const;
export type SecretKind = keyof typeof EARLIER;

/**
 * Seals the keys and passwords the server keeps, in the database's vault (packages/db vault.ts).
 * They're sealed even on a development server without a DATA_KEY: under BETTER_AUTH_SECRET, as all
 * of them were before the vault. It opens both.
 */
export class SecretBox {
  constructor(
    private readonly vault: Vault,
    private readonly authSecret: string,
  ) {}

  seal<K extends SecretKind>(kind: K, of: string, secret: string): SealedText<K> {
    return this.vault.on ? this.vault.sealText(kind, of, secret) : (sealToken(this.authSecret, secret, EARLIER[kind]) as unknown as SealedText<K>);
  }

  /** Null when it can't be opened: it was sealed under a key this server doesn't have, changed, or moved from somewhere else. */
  open<K extends SecretKind>(kind: K, of: string, sealed: SealedText<K> | string): string | null {
    const text = sealed as unknown as string;
    if (text.startsWith("cc1:")) return this.vault.readText<K, null>(kind, of, text as unknown as SealedText<K>, null);
    const opened = text.startsWith("v1.") ? openToken(this.authSecret, text, EARLIER[kind]) : null;
    // Variables used to be kept as they are. Nothing else was, so nothing else is taken unsealed.
    return opened ?? (kind === "variable" ? text : null);
  }
}
