import type { AiProviderName, AiStatus, OrgAiInput } from "@codechatter/contracts";

import type { Env } from "../config/env.js";

export const DEFAULT_ANTHROPIC_MODEL = "claude-sonnet-5";
const DEFAULT_ANTHROPIC_MAX_TOKENS = 16_000;

export type AiEnv = Pick<
  Env,
  | "AI_PROVIDER"
  | "AI_MODEL"
  | "ANTHROPIC_API_KEY"
  | "OPENAI_API_KEY"
  | "OPENAI_BASE_URL"
  | "OLLAMA_URL"
  | "AI_VISION"
  | "AI_MAX_TOKENS"
  | "AI_RATE_LIMIT"
  | "AI_RATE_WINDOW_SECONDS"
  | "AI_COMPLETE_MODEL"
  | "AI_TASK_MODEL"
>;

/** Everything needed to call a model. Only ever lives on the server. */
export type AiSettings = {
  provider: "anthropic" | "openai" | "ollama";
  model: string;
  apiKey: string;
  /** OpenAI-compatible endpoint; undefined means api.openai.com. */
  baseURL?: string;
  vision: boolean;
  /** Required by Anthropic; for OpenAI-compatible servers only sent when set (their limits vary by model). */
  maxTokens?: number;
  /** Inline completions' model (AI_COMPLETE_MODEL): a small, quick one that fills in the middle; `model` when unset. */
  completeModel?: string;
  /** The model for work nobody waits on (AI_TASK_MODEL): the gateway's "task", which automations' AI steps ask for; `model` when unset. */
  taskModel?: string;
  /** Set for an organisation's own account (org-ai.service.ts): how its provider is called, which is never where this server's settings point. */
  own?: { fetch: typeof fetch };
};

export type AiSetup = {
  settings: AiSettings | null;
  provider: AiProviderName;
  model: string | null;
  problem: string | null;
};

export const DEFAULT_OLLAMA_URL = "http://localhost:11434";

/** OLLAMA_URL (or the default) without a trailing slash, or null when it isn't an http(s) URL. */
export function ollamaUrl(env: Pick<AiEnv, "OLLAMA_URL">): string | null {
  try {
    const url = new URL(env.OLLAMA_URL || DEFAULT_OLLAMA_URL);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.toString().replace(/\/+$/, "").replace(/\/v1$/, "");
  } catch {
    return null;
  }
}

// A local server (Ollama, LM Studio, llama.cpp) needs no key.
export const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1", "0.0.0.0", "host.docker.internal"]);

/**
 * Decide which provider to use from the environment. Never throws: a
 * missing or malformed setting becomes a `problem` the setup panel shows,
 * so AI settings can't stop the API from booting.
 */
/** The server's AI: its provider and model, and the models for completions and tasks when they're set apart. */
export function resolveAiSetup(env: AiEnv): AiSetup {
  const setup = resolveProvider(env);
  if (!setup.settings) return setup;
  return { ...setup, settings: { ...setup.settings, ...(env.AI_COMPLETE_MODEL && { completeModel: env.AI_COMPLETE_MODEL }), ...(env.AI_TASK_MODEL && { taskModel: env.AI_TASK_MODEL }) } };
}

function resolveProvider(env: AiEnv): AiSetup {
  const provider = env.AI_PROVIDER || "none";
  const vision = env.AI_VISION !== "false" && env.AI_VISION !== "0" && env.AI_VISION !== "no";
  const off = (name: AiProviderName, model: string | null, problem: string): AiSetup => ({ settings: null, provider: name, model, problem });

  if (provider === "none") {
    return off("none", null, "AI is off on this server. Set AI_PROVIDER to ollama, anthropic or openai in .env, then restart the API.");
  }

  if (provider === "anthropic") {
    const model = env.AI_MODEL || DEFAULT_ANTHROPIC_MODEL;
    if (!env.ANTHROPIC_API_KEY) return off("anthropic", model, "AI_PROVIDER is anthropic but ANTHROPIC_API_KEY is empty.");
    return {
      settings: { provider: "anthropic", model, apiKey: env.ANTHROPIC_API_KEY, vision, maxTokens: env.AI_MAX_TOKENS ?? DEFAULT_ANTHROPIC_MAX_TOKENS },
      provider: "anthropic",
      model,
      problem: null,
    };
  }

  if (provider === "ollama") {
    // Ollama serves the OpenAI chat API under /v1 and needs no key. Most local models read only text.
    const model = env.AI_MODEL || null;
    const url = ollamaUrl(env);
    if (!url) return off("ollama", model, "OLLAMA_URL isn't a valid URL. It should look like http://localhost:11434.");
    if (!model) return off("ollama", null, "Set AI_MODEL to a model you've pulled into Ollama, for example qwen2.5-coder (ollama pull qwen2.5-coder).");
    const ollamaVision = env.AI_VISION === "true" || env.AI_VISION === "1" || env.AI_VISION === "yes";
    return {
      settings: { provider: "ollama", model, apiKey: "ollama", baseURL: `${url}/v1`, vision: ollamaVision, ...(env.AI_MAX_TOKENS && { maxTokens: env.AI_MAX_TOKENS }) },
      provider: "ollama",
      model,
      problem: null,
    };
  }

  if (provider === "openai") {
    const model = env.AI_MODEL || null;
    let baseURL: string | undefined;
    let local = false;
    if (env.OPENAI_BASE_URL) {
      let url: URL;
      try {
        url = new URL(env.OPENAI_BASE_URL);
      } catch {
        return off("openai", model, "OPENAI_BASE_URL isn't a valid URL. It should look like http://localhost:11434/v1.");
      }
      if (url.protocol !== "http:" && url.protocol !== "https:") {
        return off("openai", model, "OPENAI_BASE_URL must start with http:// or https://.");
      }
      baseURL = url.toString().replace(/\/+$/, "");
      local = LOCAL_HOSTS.has(url.hostname);
    }
    if (!env.OPENAI_API_KEY && !local) {
      return off("openai", model, "AI_PROVIDER is openai but OPENAI_API_KEY is empty. Only a local server such as Ollama works without a key.");
    }
    // Every OpenAI-compatible provider names its models differently, so there is no safe default.
    if (!model) return off("openai", null, "Set AI_MODEL to the model name your provider uses, for example llama3.2 for Ollama.");
    return {
      // The SDK refuses an empty key even when the server ignores it.
      settings: { provider: "openai", model, apiKey: env.OPENAI_API_KEY || "not-needed", ...(baseURL && { baseURL }), vision, ...(env.AI_MAX_TOKENS && { maxTokens: env.AI_MAX_TOKENS }) },
      provider: "openai",
      model,
      problem: null,
    };
  }

  return off("none", null, `AI_PROVIDER must be ollama, anthropic, openai or none (it is "${provider.slice(0, 40)}").`);
}

/** An organisation's own account as a setup like the server's. Without its key (it couldn't be opened) the AI is off, saying what to do. */
export function orgAiSetup(own: Omit<OrgAiInput, "key">, key: string | null, env: Pick<Env, "AI_MAX_TOKENS">, guarded: typeof fetch): AiSetup {
  const provider = own.provider === "anthropic" ? "anthropic" : "openai";
  if (!key) return { settings: null, provider, model: own.model, problem: "Your organisation's AI key can't be read any more. An owner or admin can enter it again in Settings, AI account." };
  return {
    settings: {
      provider,
      model: own.model,
      apiKey: key,
      ...(own.baseUrl && { baseURL: own.baseUrl }),
      vision: own.vision,
      ...(provider === "anthropic" && { maxTokens: env.AI_MAX_TOKENS ?? DEFAULT_ANTHROPIC_MAX_TOKENS }),
      ...(own.completeModel && { completeModel: own.completeModel }),
      // Anthropic's and OpenAI's own addresses need no checking; one that was typed does.
      own: { fetch: own.baseUrl ? guarded : fetch },
    },
    provider,
    model: own.model,
    problem: null,
  };
}

/** What the Playground may offer: the server's model, the ones named for it, and what Ollama has pulled, since those cost nothing. */
export function playableModels(setup: Pick<AiSetup, "settings" | "model">, env: Pick<Env, "AI_PLAYGROUND_MODELS" | "AI_EMBEDDING_MODEL">, pulled: readonly string[]): string[] {
  if (!setup.settings) return [];
  // An organisation's own: the models it named. The server's list is for the server's provider.
  if (setup.settings.own) return [...new Set([setup.settings.model, setup.settings.completeModel ?? setup.settings.model])];
  const named = env.AI_PLAYGROUND_MODELS.split(",").map((model) => model.trim()).filter(Boolean);
  // A model that only makes embeddings can't answer a prompt.
  const local = setup.settings.provider === "ollama" ? pulled.filter((model) => model !== env.AI_EMBEDDING_MODEL && !/embed/i.test(model)) : [];
  return [...new Set([...(setup.model ? [setup.model] : []), ...named, ...local])];
}

/** The model that makes embeddings here, if any: the one named for it, or with Ollama, one that's pulled and says so in its name. */
export function embeddingModelOf(setup: Pick<AiSetup, "settings">, env: Pick<Env, "AI_EMBEDDING_MODEL">, pulled: readonly string[]): string | null {
  if (!setup.settings || setup.settings.own || setup.settings.provider === "anthropic") return null;
  if (env.AI_EMBEDDING_MODEL) return env.AI_EMBEDDING_MODEL;
  return setup.settings.provider === "ollama" ? (pulled.find((model) => /embed/i.test(model)) ?? null) : null;
}

export function aiStatus(setup: AiSetup, env: Pick<AiEnv, "AI_RATE_LIMIT" | "AI_RATE_WINDOW_SECONDS">): AiStatus {
  return {
    configured: setup.settings !== null,
    provider: setup.provider,
    model: setup.model,
    own: false,
    vision: setup.settings?.vision ?? false,
    problem: setup.problem,
    limit: { requests: env.AI_RATE_LIMIT, windowSeconds: env.AI_RATE_WINDOW_SECONDS },
    ollama: null,
  };
}
