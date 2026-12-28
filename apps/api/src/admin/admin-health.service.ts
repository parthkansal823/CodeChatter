/** Read existing API/runner checks and exact Prometheus gauges through bounded private requests, returning no service credentials or room contents. */
import type { AdminHealth } from "@codechatter/contracts";
import type { DbHandle } from "@codechatter/db";
import { Inject, Injectable } from "@nestjs/common";
import type { Redis } from "ioredis";

import { collabAddress } from "../collab/collab.client.js";
import type { Env } from "../config/env.js";
import { DB, ENV, VALKEY } from "../infra/tokens.js";
import { ServerHealthService } from "../metrics/server-health.service.js";
import { ResealService, type VaultState } from "../vault/reseal.service.js";

type Check = AdminHealth["checks"][number];

/** Registry-wide service labels accompany these gauges; missing/NaN is never zero. */
export function readPrometheusGauge(text: string, name: string): number | null {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const matches = [...text.matchAll(new RegExp(`^${escaped}(?:\\{[^\\r\\n]*\\})?\\s+([^\\s]+)(?:\\s+[^\\s]+)?\\s*$`, "gm"))];
  if (matches.length !== 1) return null;
  const value = Number(matches[0]![1]);
  return Number.isFinite(value) && value >= 0 ? value : null;
}

/** What the runner's health check says of where rooms run, in words. An older runner doesn't say what runs their containers. */
export function runnerDetail(body: { driver?: unknown; runtime?: unknown; ownKernel?: unknown }): string {
  const driver = body.driver === "docker" || body.driver === "kubernetes" ? body.driver : "unknown";
  if (body.ownKernel === false) return `Driver: ${driver}. Rooms share the server's kernel.`;
  if (body.ownKernel === true && typeof body.runtime === "string" && /^[\w.-]{1,64}$/.test(body.runtime)) return `Driver: ${driver}. Rooms run with ${body.runtime}, behind a kernel of their own.`;
  return `Driver: ${driver}`;
}

/** The disk rooms are kept on, when the runner looks at it (SANDBOX_DISK_PATH). */
export function diskDetail(disk: unknown): { low: boolean; text: string } {
  const { freeMb, low } = (disk ?? {}) as { freeMb?: unknown; low?: unknown };
  if (typeof freeMb !== "number" || !Number.isFinite(freeMb)) return { low: false, text: "" };
  const free = `${(freeMb / 1024).toFixed(freeMb < 10_240 ? 1 : 0)} GB`;
  return low === true ? { low: true, text: ` The disk is nearly full (${free} left), so no sandbox starts.` } : { low: false, text: ` ${free} of disk left.` };
}

/** Whether what the database keeps is encrypted, and with which key, in words. */
export function vaultDetail(state: VaultState): string {
  if (!state.on) return "Not encrypted in the database: DATA_KEY isn't set.";
  const key = `with the DATA_KEY ${state.keyId}`;
  if (!state.doneAt || state.olderKeys.length) return `Encrypted ${key}. What was written before is still being encrypted with it${state.olderKeys.length ? ", so keep the older key in DATA_KEY" : ""}.`;
  return `All encrypted ${key}. An older key isn't needed any more.`;
}

/** The database is backed up once a night, so two nights without one is a problem. */
const BACKUP_LATE_HOURS = 26;

/** When the last backup finished, in words. A server that isn't backed up by CodeChatter's own service has none here. */
export function backupDetail(at: Date | null, now = Date.now()): { status: Check["status"]; text: string } {
  if (!at) return { status: "unknown", text: "No backup has finished that this server knows of. If yours are made some other way, watch them there." };
  const hours = Math.max(0, Math.round((now - at.getTime()) / 3_600_000));
  const ago = hours < 1 ? "less than an hour" : hours < 48 ? `${hours} ${hours === 1 ? "hour" : "hours"}` : `${Math.round(hours / 24)} days`;
  return { status: hours > BACKUP_LATE_HOURS ? "down" : "up", text: `The last one finished ${ago} ago.` };
}

export async function deadline<T>(operation: Promise<T>, ms = 3_000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try { return await Promise.race([operation, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("ProbeTimeout")), ms); })]); }
  finally { clearTimeout(timer); }
}

async function responseText(response: Response): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = "", bytes = 0;
  for (;;) {
    const part = await reader.read();
    if (part.done) return text + decoder.decode();
    bytes += part.value.byteLength;
    if (bytes > 2_000_000) { await reader.cancel(); throw new Error("ProbeTooLarge"); }
    text += decoder.decode(part.value, { stream: true });
  }
}

@Injectable()
export class AdminHealthService {
  constructor(@Inject(DB) private readonly handle: DbHandle, @Inject(VALKEY) private readonly redis: Redis, @Inject(ENV) private readonly env: Env, private readonly reseal: ResealService, private readonly health: ServerHealthService) {}

  private check(id: string, label: string, status: Check["status"], detail: string | null = null, value: number | null = null): Check {
    return { id, label, status, checkedAt: new Date().toISOString(), detail, value };
  }

  private async probe(id: string, label: string, operation: () => Promise<unknown>): Promise<Check> {
    try { await deadline(operation()); return this.check(id, label, "up"); }
    catch { return this.check(id, label, "down", "The check did not complete successfully."); }
  }

  private async metrics(base: string | undefined, definitions: Array<[string, string, string]>): Promise<Check[]> {
    if (!base) return definitions.map(([id, label]) => this.check(id, label, "unknown", "The service metrics address is not configured."));
    try {
      const response = await fetch(new URL("/metrics", base), { headers: this.env.METRICS_TOKEN ? { authorization: `Bearer ${this.env.METRICS_TOKEN}` } : {}, signal: AbortSignal.timeout(3_000), redirect: "error" });
      if (!response.ok) return definitions.map(([id, label]) => this.check(id, label, "unknown", "Metrics could not be read."));
      const body = await responseText(response);
      return definitions.map(([id, label, metric]) => {
        const value = readPrometheusGauge(body, metric);
        return this.check(id, label, value === null ? "unknown" : "up", value === null ? "No current value was exposed." : "Reported by this service instance.", value);
      });
    } catch { return definitions.map(([id, label]) => this.check(id, label, "down", "The metrics endpoint could not be reached.")); }
  }

  private async runner(): Promise<Check> {
    try {
      const response = await fetch(new URL("/healthz", this.env.RUNNER_URL), { signal: AbortSignal.timeout(3_000), redirect: "error" });
      const body = JSON.parse(await responseText(response)) as Parameters<typeof runnerDetail>[0] & { disk?: unknown };
      const disk = diskDetail(body.disk);
      return this.check("runner", "Runner", response.ok && !disk.low ? "up" : "down", runnerDetail(body).replace(/([^.])$/, "$1.") + disk.text);
    } catch { return this.check("runner", "Runner", "down", "The runner health check could not be reached."); }
  }

  private async vault(): Promise<Check> {
    try {
      const state = await deadline(this.reseal.state());
      return this.check("vault", "Code and keys", state.on ? "up" : "down", vaultDetail(state));
    } catch { return this.check("vault", "Code and keys", "unknown", "The check did not complete successfully."); }
  }

  private async backup(): Promise<Check> {
    try {
      const { status, text } = backupDetail(await deadline(this.health.backupAt()));
      return this.check("backup", "Backups", status, text);
    } catch { return this.check("backup", "Backups", "unknown", "The check did not complete successfully."); }
  }

  private async needs(): Promise<Check[]> {
    const { dependencies } = await this.health.read();
    return ([["mail", "Mail"], ["files", "Files' storage"]] as const).flatMap(([id, label]) => (dependencies[id] === undefined ? [] : [this.check(id, label, dependencies[id] ? "up" : "down", dependencies[id] ? null : "It doesn't answer, or refuses our sign-in.")]));
  }

  async read(): Promise<AdminHealth> {
    const collab = collabAddress(this.env) ?? undefined;
    const [database, vault, valkey, needs, backup, runner, runnerMetrics, collabMetrics] = await Promise.all([
      this.probe("database", "Database", () => this.handle.sql`select 1`),
      this.vault(),
      this.probe("valkey", "Valkey", () => this.redis.ping()),
      this.needs(),
      this.backup(),
      this.runner(),
      this.metrics(this.env.RUNNER_URL, [["sandboxes", "Sandboxes running", "codechatter_runner_sandboxes"]]),
      this.metrics(collab, [["documents", "Documents open", "codechatter_collab_documents_loaded"], ["connections", "Live connections", "codechatter_collab_connections"]]),
    ]);
    return { checkedAt: new Date().toISOString(), checks: [this.check("api", "API", "up", "Serving this request."), database, vault, valkey, ...needs, backup, runner, ...runnerMetrics, ...collabMetrics] };
  }
}
