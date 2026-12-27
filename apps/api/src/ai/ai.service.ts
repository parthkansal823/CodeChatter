import type { AiPromptModels, AiStatus, AiTokenCount, AiUsage } from "@codechatter/contracts";
import { schema, type DbHandle } from "@codechatter/db";
import { Inject, Injectable, Logger } from "@nestjs/common";
import { and, count, eq, gte, like, max, min, notLike } from "drizzle-orm";
import type { Redis } from "ioredis";

import type { Env } from "../config/env.js";
import { GUEST_DOMAIN } from "../demo/guest-domain.js";
import { DB, ENV, VALKEY } from "../infra/tokens.js";
import { MessagesService } from "../messages/messages.service.js";
import { aiStatus, embeddingModelOf, ollamaUrl, playableModels, resolveAiSetup, type AiSetup } from "./ai.config.js";
import { COMPLETION } from "./complete.js";
import { createProvider, type AiProvider } from "./providers.js";
import { OrgAiService } from "./org-ai.service.js";
import { OrgUsageService } from "../orgs/org-usage.service.js";
import { RateLimiter, type RateDecision } from "./rate-limit.js";
import type { ActivityRow, ChatLine } from "./summary.js";
import { UsageTracker } from "./usage.js";

/** The AI an organisation's rooms use: its own account, or the server's. */
export type RoomAi = { setup: AiSetup; provider: AiProvider | null; contextChars: number };
/** Hosted models take far more; a room's own share of it is this. */
const HOSTED_CONTEXT_CHARS = 48_000;

/** The configured model (if any), the per-person limit and usage counters. Settings are read once at boot, so .env changes need an API restart. */
@Injectable()
export class AiService {
  private readonly logger = new Logger("AI");
  private readonly setup: AiSetup;
  private readonly server: RoomAi;
  private readonly limiter: RateLimiter;
  private readonly completionLimiter: RateLimiter;
  private readonly gatewayLimiter: RateLimiter;
  private readonly usageTracker: UsageTracker;

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(VALKEY) redis: Redis,
    @Inject(DB) private readonly handle: DbHandle,
    private readonly messages: MessagesService,
    private readonly orgUsage: OrgUsageService,
    private readonly orgAi: OrgAiService,
  ) {
    this.setup = resolveAiSetup(env);
    this.server = {
      setup: this.setup,
      provider: createProvider(this.setup.settings),
      // Ollama's default context window is small; a longer prompt loses its start (the instructions) silently.
      contextChars: env.AI_CONTEXT_CHARS ?? (this.setup.provider === "ollama" ? 8_000 : HOSTED_CONTEXT_CHARS),
    };
    this.limiter = new RateLimiter(redis, { limit: env.AI_RATE_LIMIT, windowSeconds: env.AI_RATE_WINDOW_SECONDS });
    // Inline completions come many to a minute while someone types, so they count in a bucket of their own.
    this.completionLimiter = new RateLimiter(redis, { limit: env.AI_COMPLETE_RATE_LIMIT, windowSeconds: COMPLETION.windowSeconds, prefix: "ai:complete" });
    this.gatewayLimiter = new RateLimiter(redis, { limit: Math.max(1, env.AI_GATEWAY_RATE_LIMIT), windowSeconds: env.AI_RATE_WINDOW_SECONDS, prefix: "ai:gateway" });
    this.usageTracker = new UsageTracker(redis);
    if (this.server.provider) this.logger.log(`AI copilot: ${this.setup.provider} (${this.setup.model})`);
    else this.logger.log(`AI copilot off: ${this.setup.problem}`);
  }

  /** The AI for an organisation's rooms. Ask for it with each request: an owner or admin can change it at any time. */
  async forOrg(orgId: string): Promise<RoomAi> {
    const own = await this.orgAi.of(orgId);
    return own ? { setup: own.setup, provider: own.provider, contextChars: HOSTED_CONTEXT_CHARS } : this.server;
  }

  private local: { at: number; value: AiStatus["ollama"] } | null = null;

  /**
   * Ollama on this server's machine, if it answers within a moment: the setup
   * panel offers its models, and with AI_PROVIDER=ollama it confirms the link.
   * Checked at most every 30 seconds.
   */
  async localOllama(): Promise<AiStatus["ollama"]> {
    if (this.setup.provider !== "none" && this.setup.provider !== "ollama") return null;
    if (this.local && Date.now() - this.local.at < 30_000) return this.local.value;
    const url = ollamaUrl(this.env);
    let value: AiStatus["ollama"] = null;
    if (url) {
      try {
        const response = await fetch(`${url}/api/tags`, { signal: AbortSignal.timeout(600) });
        const body = (await response.json()) as { models?: Array<{ name?: unknown }> };
        if (response.ok) value = { url, models: (body.models ?? []).map((m) => String(m.name ?? "")).filter(Boolean).slice(0, 50) };
      } catch {
        // Not installed or not running: nothing to offer.
      }
    }
    this.local = { at: Date.now(), value };
    return value;
  }

  async promptModels({ setup, contextChars }: RoomAi): Promise<AiPromptModels> {
    const local = setup === this.setup ? await this.localOllama() : null;
    const anthropic = setup.provider === "anthropic";
    return {
      models: playableModels(setup, this.env, local?.models ?? []),
      default: setup.settings ? setup.model : null,
      // Current Claude models refuse sampling settings, and it has no JSON switch.
      temperature: !anthropic,
      json: !anthropic,
      oneAtATime: setup.provider === "ollama",
      contextChars,
      gateway: { on: Boolean(setup.settings) && this.env.AI_GATEWAY_RATE_LIMIT > 0, requests: this.env.AI_GATEWAY_RATE_LIMIT, windowSeconds: this.env.AI_RATE_WINDOW_SECONDS },
      embedding: embeddingModelOf(setup, this.env, local?.models ?? []),
    };
  }

  /** What a page is told: about the server's AI, or a room's. Never a key. */
  async status(ai: RoomAi = this.server): Promise<AiStatus> {
    return { ...aiStatus(ai.setup, this.env), ...(ai === this.server ? { ollama: await this.localOllama() } : { own: true }) };
  }

  /** Requests to the AI allowed for each person in a while. */
  get limit(): AiStatus["limit"] {
    return { requests: this.env.AI_RATE_LIMIT, windowSeconds: this.env.AI_RATE_WINDOW_SECONDS };
  }

  hit(userId: string): Promise<RateDecision> {
    return this.limiter.hit(userId);
  }

  hitCompletion(userId: string): Promise<RateDecision> {
    return this.completionLimiter.hit(userId);
  }

  /** Inline completions allowed per person per minute. */
  get completionLimit(): number {
    return this.env.AI_COMPLETE_RATE_LIMIT;
  }

  hitGateway(roomId: string): Promise<RateDecision> {
    return this.gatewayLimiter.hit(roomId);
  }

  /** What the AI gateway needs to know about a room. Null when it's gone or archived. */
  async gatewayRoom(roomId: string): Promise<{ kind: "workspace" | "interview"; ownerId: string | null; orgId: string; guest: boolean } | null> {
    const { rooms, user } = schema;
    const [row] = await this.handle.db
      .select({ kind: rooms.kind, ownerId: rooms.createdBy, orgId: rooms.orgId, email: user.email, archivedAt: rooms.archivedAt })
      .from(rooms)
      .leftJoin(user, eq(rooms.createdBy, user.id))
      .where(eq(rooms.id, roomId))
      .limit(1);
    if (!row || row.archivedAt) return null;
    return { kind: row.kind, ownerId: row.ownerId, orgId: row.orgId, guest: row.email?.endsWith(`@${GUEST_DOMAIN}`) ?? false };
  }

  /** Count a call: to the person who made it (for one from code or an automation, the room's owner), and to the room's organisation. */
  async record(userId: string | null, tokens: AiTokenCount, roomId: string, from: "person" | "code" = "person"): Promise<void> {
    const code = from === "code";
    await Promise.all([
      userId && this.usageTracker.record(userId, tokens),
      this.orgUsage.add(roomId, code ? null : userId, code ? "ai-code" : "ai", { tokens: tokens.inputTokens + tokens.outputTokens, estimated: tokens.estimated }),
    ]);
  }

  async usage(userId: string): Promise<AiUsage> {
    const [totals, window] = await Promise.all([this.usageTracker.totals(userId), this.limiter.peek(userId)]);
    return { ...totals, rateLimit: { limit: this.env.AI_RATE_LIMIT, windowSeconds: this.env.AI_RATE_WINDOW_SECONDS, ...window } };
  }

  /** Chat since `since`, oldest first. */
  async chatSince(roomId: string, since: Date): Promise<ChatLine[]> {
    const page = await this.messages.list(roomId, { limit: 200 });
    return page
      .filter((m) => Date.parse(m.createdAt) >= since.getTime())
      .reverse()
      .map((m) => ({ createdAt: m.createdAt, author: m.author?.name ?? "Someone", kind: m.kind, body: m.body }));
  }

  /** Who saved edits to the room's documents since `since` (the update log keeps who and when, not what). */
  async activitySince(roomId: string, since: Date): Promise<ActivityRow[]> {
    const { docUpdates, user } = schema;
    const rows = await this.handle.db
      .select({ docName: docUpdates.docName, who: user.name, edits: count(), first: min(docUpdates.ts), last: max(docUpdates.ts) })
      .from(docUpdates)
      .leftJoin(user, eq(docUpdates.userId, user.id))
      // Room codes are 6 letters and digits, so they can't carry LIKE wildcards.
      // Someone's private notes (room:ID:mine:USER) aren't the room's activity.
      .where(and(like(docUpdates.docName, `room:${roomId}:%`), notLike(docUpdates.docName, `room:${roomId}:mine:%`), gte(docUpdates.ts, since)))
      .groupBy(docUpdates.docName, user.name)
      .limit(200);
    return rows.flatMap((row) => (row.first && row.last ? [{ docName: row.docName, who: row.who, edits: row.edits, first: row.first, last: row.last }] : []));
  }
}
