/**
 * An organisation's own AI (Settings, AI account): its provider, model and key, used in its rooms in place of the server's. The key is sealed with the
 * server's secret (github/token-box.ts), opened only to call the provider, and never sent to a page.
 */
import { keyHint, sameDestination, type OrgAiInput, type OrgAiProvider, type OrgAiTest, type OrgAiView } from "@codechatter/contracts";
import { schema, type DbHandle } from "@codechatter/db";
import { BadRequestException, Inject, Injectable } from "@nestjs/common";
import { eq } from "drizzle-orm";

import type { Env } from "../config/env.js";
import { openToken, sealToken } from "../github/token-box.js";
import { DB, ENV } from "../infra/tokens.js";
import { orgAiSetup, resolveAiSetup, type AiSetup } from "./ai.config.js";
import { AddressRefusedError, checkAddress, internetFetch, privateHosts } from "./internet-fetch.js";
import { createProvider, describeAiError, type AiProvider } from "./providers.js";
import { nothingToHide } from "./secret-shield.js";

const PURPOSE = "org-ai-key v1";
/** Clients kept ready, one an organisation. */
const KEPT = 200;
const TEST_MS = 20_000;

type Row = typeof schema.orgAi.$inferSelect;
export type OrgAi = { setup: AiSetup; provider: AiProvider | null };

@Injectable()
export class OrgAiService {
  private readonly hosts: string[];
  private readonly fetch: typeof fetch;
  private readonly ready = new Map<string, OrgAi & { saved: number }>();

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(ENV) private readonly env: Env,
  ) {
    this.hosts = privateHosts(env.AI_ORG_PRIVATE_HOSTS);
    this.fetch = internetFetch(this.hosts);
  }

  /** The organisation's own AI, or null when its rooms use the server's. Read each time, so a change counts from the next question. */
  async of(orgId: string): Promise<OrgAi | null> {
    const row = await this.row(orgId);
    if (!row) {
      this.ready.delete(orgId);
      return null;
    }
    const known = this.ready.get(orgId);
    if (known?.saved === row.updatedAt.getTime()) return known;
    const setup = this.setup(row, openToken(this.env.BETTER_AUTH_SECRET, row.keySealed, PURPOSE));
    const made = { setup, provider: createProvider(setup.settings), saved: row.updatedAt.getTime() };
    if (this.ready.size >= KEPT) this.ready.delete(this.ready.keys().next().value!);
    this.ready.set(orgId, made);
    return made;
  }

  async view(orgId: string): Promise<OrgAiView> {
    const { orgAi, user } = schema;
    const [found] = await this.handle.db.select({ row: orgAi, by: user.name }).from(orgAi).leftJoin(user, eq(orgAi.updatedBy, user.id)).where(eq(orgAi.orgId, orgId)).limit(1);
    const server = resolveAiSetup(this.env);
    return {
      own: found
        ? {
            provider: found.row.provider as OrgAiProvider,
            baseUrl: found.row.baseUrl,
            model: found.row.model,
            completeModel: found.row.completeModel,
            vision: found.row.vision,
            keyHint: found.row.keyHint,
            unreadable: openToken(this.env.BETTER_AUTH_SECRET, found.row.keySealed, PURPOSE) === null,
            updatedBy: found.by,
            updatedAt: found.row.updatedAt.toISOString(),
          }
        : null,
      server: { configured: server.settings !== null, provider: server.provider, model: server.model },
    };
  }

  async save(orgId: string, userId: string, input: OrgAiInput): Promise<void> {
    const key = await this.usable(orgId, input);
    const { provider, baseUrl, model, completeModel, vision } = input;
    const values = { provider, baseUrl, model, completeModel, vision, keySealed: sealToken(this.env.BETTER_AUTH_SECRET, key, PURPOSE), keyHint: keyHint(key), updatedBy: userId, updatedAt: new Date() };
    await this.handle.db.insert(schema.orgAi).values({ orgId, ...values }).onConflictDoUpdate({ target: schema.orgAi.orgId, set: values });
  }

  /** Back to the server's AI. False when there was nothing to forget. */
  async remove(orgId: string): Promise<boolean> {
    const gone = await this.handle.db.delete(schema.orgAi).where(eq(schema.orgAi.orgId, orgId)).returning({ orgId: schema.orgAi.orgId });
    this.ready.delete(orgId);
    return gone.length > 0;
  }

  /** One short question, to see the key and the model work before anyone depends on them. */
  async test(orgId: string, input: OrgAiInput): Promise<OrgAiTest> {
    const setup = this.setup(input, await this.usable(orgId, input));
    const started = Date.now();
    const ms = () => Date.now() - started;
    try {
      let said = "";
      let ended = false;
      for await (const piece of createProvider(setup.settings)!.stream(nothingToHide({ system: "", messages: [{ role: "user" as const, content: "Answer with the one word: ready" }], tuning: { model: input.model } }), AbortSignal.timeout(TEST_MS))) {
        if (piece.type === "text") said += piece.text;
        else ended = !piece.unfinished;
      }
      // A web page answers too: an answer from a model has words, or at least says it has ended.
      if (!said.trim() && !ended) return { ok: false, message: "Something answered, but not a model. Check the address: most end in /v1.", ms: ms() };
      return { ok: true, message: said.trim() ? `${input.model} answered.` : `${input.model} took the question but wrote nothing. Try it in a room.`, ms: ms() };
    } catch (error) {
      return { ok: false, message: describeAiError(error, setup.settings!, false) ?? "The provider didn't answer in 20 seconds.", ms: ms() };
    }
  }

  /** The key to use with these settings: the one that was typed, or the saved one when it still goes to the same place. */
  private async usable(orgId: string, input: OrgAiInput): Promise<string> {
    const key = input.key ?? (await this.savedKey(orgId, input));
    if (input.baseUrl) {
      try {
        await checkAddress(input.baseUrl, this.hosts);
      } catch (error) {
        throw error instanceof AddressRefusedError ? new BadRequestException(error.message) : error;
      }
    }
    return key;
  }

  private async savedKey(orgId: string, input: OrgAiInput): Promise<string> {
    const row = await this.row(orgId);
    if (!row) throw new BadRequestException("Enter the provider's API key.");
    // A saved key is never sent somewhere it wasn't given for.
    if (!sameDestination(input, { provider: row.provider as OrgAiProvider, baseUrl: row.baseUrl })) throw new BadRequestException("Enter the key for this provider: the saved one is for another.");
    const key = openToken(this.env.BETTER_AUTH_SECRET, row.keySealed, PURPOSE);
    if (!key) throw new BadRequestException("The saved key can't be read any more. Enter it again.");
    return key;
  }

  private setup(input: Omit<OrgAiInput, "key" | "provider"> & { provider: string }, key: string | null): AiSetup {
    return orgAiSetup({ ...input, provider: input.provider as OrgAiProvider }, key, this.env, this.fetch);
  }

  private async row(orgId: string): Promise<Row | null> {
    const [row] = await this.handle.db.select().from(schema.orgAi).where(eq(schema.orgAi.orgId, orgId)).limit(1);
    return row ?? null;
  }
}
