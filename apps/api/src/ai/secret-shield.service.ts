import { createHmac } from "node:crypto";

import { isSecretName, knownSecrets, type KnownSecrets } from "@codechatter/contracts";
import { Inject, Injectable, Logger, ServiceUnavailableException } from "@nestjs/common";

import { ConnectionsVault } from "../automations/connections-vault.js";
import type { Env } from "../config/env.js";
import { ENV } from "../infra/tokens.js";
import { RunnerClient } from "../runner/runner.client.js";
import { SecretShield } from "./secret-shield.js";

const READ_WITHIN_MS = 10_000;
/** Whose name is on the request to the runner. Nobody's: the room's files are looked through for everyone. */
const NOBODY = { id: "secret-shield", name: "CodeChatter" };

/** A room's shield: made from what its .env and key files hold now, as they are in the editor, and its automations' connections and variables. */
@Injectable()
export class SecretShields {
  private readonly logger = new Logger("Secret shield");
  private readonly recent = new Map<string, { at: number; known: Promise<KnownSecrets> }>();

  constructor(
    private readonly runner: RunnerClient,
    private readonly vault: ConnectionsVault,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /**
   * `within`: how old, in ms, the answer may be, for what asks many times a minute. If the files can't be read nothing goes to the AI:
   * without them, a password that looks like any word wouldn't be recognised.
   */
  async forRoom(roomId: string, within = 0): Promise<SecretShield> {
    const now = Date.now();
    let recent = this.recent.get(roomId);
    if (!recent || now - recent.at > within) {
      recent = { at: now, known: this.read(roomId) };
      this.recent.set(roomId, recent);
      for (const [id, { at }] of this.recent) if (now - at > 60_000) this.recent.delete(id);
    }
    const mine = recent;
    try {
      return new SecretShield(createHmac("sha256", this.env.SERVICE_SECRET).update(`secret-marks:${roomId}`).digest(), await mine.known);
    } catch (error) {
      if (this.recent.get(roomId) === mine) this.recent.delete(roomId);
      this.logger.warn(`Room ${roomId}'s secrets couldn't be read, so nothing went to the AI: ${error instanceof Error ? error.message : String(error)}`);
      throw new ServiceUnavailableException("Nothing was sent to the AI: this room's files couldn't be checked for secrets just now. Try again in a moment.");
    }
  }

  private async read(roomId: string): Promise<KnownSecrets> {
    const files: Array<{ path: string; text: string }> = [];
    let after: string | undefined;
    do {
      const page = await this.runner.exportFiles(roomId, after, NOBODY, AbortSignal.timeout(READ_WITHIN_MS), "private");
      for (const { path, text } of page.files) if (text) files.push({ path, text });
      after = page.next ?? undefined;
    } while (after !== undefined);
    return knownSecrets(files, await this.kept(roomId));
  }

  /** What the room's automations sign in with. */
  private async kept(roomId: string): Promise<Array<{ name: string; value: string }>> {
    const { connections, variables } = await this.vault.forRun(roomId);
    const signIns = Object.entries(connections).flatMap(([name, { value }]) => {
      if (value.type === "SECRET_TEXT") return [{ name, value: value.secret_text }];
      if (value.type === "BASIC_AUTH") return [{ name, value: value.password }];
      return Object.entries(value.props).flatMap(([field, item]) => (typeof item === "string" && isSecretName(field) ? [{ name: `${name} (${field})`, value: item }] : []));
    });
    return [...signIns, ...Object.entries(variables).flatMap(([name, value]) => (isSecretName(name) ? [{ name, value }] : []))];
  }
}
