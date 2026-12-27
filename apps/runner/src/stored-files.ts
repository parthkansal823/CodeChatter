/**
 * A room's binary files, by their SHA-256. The API keeps them (apps/api/src/blobs/runner-files.controller.ts): the runner is next to code nobody
 * has read, so it has neither the object store's keys nor the one the files are encrypted with.
 */
import { signServiceToken } from "@codechatter/auth/service-token";
import { roomFilesSubject, type BlobRef } from "@codechatter/contracts";

/** The API may be starting again: a file that isn't fetched now stays out of the sandbox until it changes. */
const WAITS_MS = [500, 1_500, 4_000, 8_000];
const TIMEOUT_MS = 30_000;
/** What a program changes next waits for this one. */
const GIVE_UP_MS = 40_000;
/** A new sandbox can want hundreds at once. */
const AT_ONCE = 8;

export class StoredFiles {
  private running = 0;
  private readonly waiting: Array<() => void> = [];

  constructor(
    private readonly api: { apiUrl: string; secret: string },
    private readonly roomId: string,
    private readonly waits: readonly number[] = WAITS_MS,
  ) {}

  /** Null when the room has no such bytes, "not kept" when this server keeps no binary files. */
  async get(sha256: string): Promise<Buffer | null | "not kept"> {
    const answer = await this.ask("GET", sha256);
    if (answer.status === 404) return null;
    if (answer.status === 501) return "not kept";
    return answer.body;
  }

  /** False when this server keeps no binary files. */
  async put(blob: BlobRef, bytes: Uint8Array): Promise<boolean> {
    return (await this.ask("PUT", blob.sha256, { bytes, type: blob.type })).status !== 501;
  }

  private async ask(method: "GET" | "PUT", sha256: string, sent?: { bytes: Uint8Array; type: string }): Promise<{ status: number; body: Buffer }> {
    if (this.running >= AT_ONCE) await new Promise<void>((go) => this.waiting.push(go));
    this.running++;
    try {
      const until = Date.now() + GIVE_UP_MS;
      for (let attempt = 0; ; attempt++) {
        const answer = await this.once(method, sha256, sent).catch((error: unknown) => error);
        if (!(answer instanceof Error)) return answer as { status: number; body: Buffer };
        const wait = this.waits[attempt];
        if (wait === undefined || answer instanceof Refused || Date.now() + wait > until) throw answer;
        await new Promise((resolve) => setTimeout(resolve, wait));
      }
    } finally {
      this.running--;
      this.waiting.shift()?.();
    }
  }

  private async once(method: "GET" | "PUT", sha256: string, sent?: { bytes: Uint8Array; type: string }): Promise<{ status: number; body: Buffer }> {
    const token = signServiceToken(this.api.secret, { aud: "api", sub: roomFilesSubject(this.roomId) }, 60);
    const answer = await fetch(`${this.api.apiUrl}/api/internal/rooms/${this.roomId}/files/${sha256}`, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(sent && { "content-type": "application/octet-stream", "x-file-type": sent.type }) },
      ...(sent && { body: sent.bytes as BodyInit }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = Buffer.from(await answer.arrayBuffer());
    if (answer.ok || answer.status === 501 || (answer.status === 404 && method === "GET")) return { status: answer.status, body };
    const said = `the API answered ${answer.status} for a file of room ${this.roomId}`;
    // 429 and what's wrong on its side can pass. The rest won't.
    throw answer.status === 429 || answer.status >= 500 ? new Error(said) : new Refused(said);
  }
}

class Refused extends Error {}
