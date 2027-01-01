import { MAX_FINDINGS, scanSecrets, type SecretFinding } from "@codechatter/contracts";
import { UnprocessableEntityException } from "@nestjs/common";

/*
 * Keys and passwords in files about to leave for GitHub (a commit, a new repository, a gist). What one looks like is in
 * packages/contracts/src/secrets.ts. Placeholders ("changeme", "${API_KEY}", "your-key-here") and a line marked `gitleaks:allow`
 * or `pragma: allowlist secret` are let through. The preview shows only a secret's ends.
 */

/** Refuse files with secrets in them, unless the sender has seen the findings and goes ahead; the findings either way. */
export const refuseSecrets = (files: ReadonlyArray<{ path: string; content: string | null }>, allow: boolean, what: string): SecretFinding[] =>
  refuseFound(scanSecrets(files), allow, what);

/** The same, for what a look through the files has found already. */
export function refuseFound(findings: SecretFinding[], allow: boolean, what: string): SecretFinding[] {
  if (findings.length && !allow) {
    const count = findings.length >= MAX_FINDINGS ? `${MAX_FINDINGS} or more` : String(findings.length);
    throw new UnprocessableEntityException({
      message: `This ${what} looks like it has ${count === "1" ? "a key or password" : `${count} keys or passwords`} in it. Take ${count === "1" ? "it" : "them"} out, or go ahead if ${count === "1" ? "it isn't a real secret" : "they aren't real secrets"}.`,
      secrets: findings,
    });
  }
  return findings;
}
