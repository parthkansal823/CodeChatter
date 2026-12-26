import { describe, expect, it } from "vitest";

import { aiStatus, DEFAULT_ANTHROPIC_MODEL, resolveAiSetup, type AiEnv } from "./ai.config.js";
import { AnthropicProvider, createProvider, OpenAiCompatibleProvider } from "./providers.js";
import { embeddingModelOf, playableModels } from "./ai.config.js";

const env = (overrides: Partial<AiEnv> = {}): AiEnv => ({
  AI_PROVIDER: "none",
  AI_MODEL: "",
  ANTHROPIC_API_KEY: "",
  OPENAI_API_KEY: "",
  OPENAI_BASE_URL: "",
  OLLAMA_URL: "",
  AI_VISION: "",
  AI_MAX_TOKENS: undefined,
  AI_RATE_LIMIT: 30,
  AI_RATE_WINDOW_SECONDS: 600,
  AI_COMPLETE_MODEL: "",
  AI_TASK_MODEL: "",
  ...overrides,
});

describe("resolveAiSetup", () => {
  it("keeps a model for completions and one for tasks when they're set apart, and none when they aren't", () => {
    const apart = resolveAiSetup(env({ AI_PROVIDER: "ollama", AI_MODEL: "gemma4:e4b", AI_COMPLETE_MODEL: "qwen2.5-coder:1.5b", AI_TASK_MODEL: "gemma4:12b" }));
    expect(apart.settings).toMatchObject({ model: "gemma4:e4b", completeModel: "qwen2.5-coder:1.5b", taskModel: "gemma4:12b" });
    const one = resolveAiSetup(env({ AI_PROVIDER: "ollama", AI_MODEL: "gemma4:e4b" }));
    expect(one.settings && ("completeModel" in one.settings || "taskModel" in one.settings)).toBe(false);
    expect(resolveAiSetup(env({ AI_COMPLETE_MODEL: "x" })).settings).toBeNull();
  });

  it("runs Ollama locally with no key, text only, through its OpenAI-compatible API", () => {
    const setup = resolveAiSetup(env({ AI_PROVIDER: "ollama", AI_MODEL: "qwen3:4b" }));
    expect(setup.problem).toBeNull();
    expect(setup.settings).toMatchObject({ provider: "ollama", model: "qwen3:4b", baseURL: "http://localhost:11434/v1", vision: false });
    expect(createProvider(setup.settings)).toBeInstanceOf(OpenAiCompatibleProvider);
  });

  it("takes OLLAMA_URL with or without /v1, and asks for a model", () => {
    const docker = resolveAiSetup(env({ AI_PROVIDER: "ollama", AI_MODEL: "llama3.2", OLLAMA_URL: "http://host.docker.internal:11434/v1/", AI_VISION: "true" }));
    expect(docker.settings).toMatchObject({ baseURL: "http://host.docker.internal:11434/v1", vision: true });
    expect(resolveAiSetup(env({ AI_PROVIDER: "ollama" })).problem).toMatch(/ollama pull/);
    expect(resolveAiSetup(env({ AI_PROVIDER: "ollama", AI_MODEL: "x", OLLAMA_URL: "ftp://nope" })).problem).toMatch(/OLLAMA_URL/);
  });

  it("is off by default, with a reason", () => {
    const setup = resolveAiSetup(env());
    expect(setup.settings).toBeNull();
    expect(setup.provider).toBe("none");
    expect(setup.problem).toMatch(/AI_PROVIDER/);
    expect(createProvider(setup.settings)).toBeNull();
  });

  it("uses Claude Sonnet 5 by default for anthropic", () => {
    const setup = resolveAiSetup(env({ AI_PROVIDER: "anthropic", ANTHROPIC_API_KEY: "sk-test" }));
    expect(setup.settings).toMatchObject({ provider: "anthropic", model: DEFAULT_ANTHROPIC_MODEL, vision: true, maxTokens: 16_000 });
    expect(DEFAULT_ANTHROPIC_MODEL).toBe("claude-sonnet-5");
    expect(createProvider(setup.settings)).toBeInstanceOf(AnthropicProvider);
  });

  it("needs a key for anthropic", () => {
    const setup = resolveAiSetup(env({ AI_PROVIDER: "anthropic" }));
    expect(setup.settings).toBeNull();
    expect(setup.problem).toMatch(/ANTHROPIC_API_KEY/);
  });

  it("accepts a local OpenAI-compatible server without a key", () => {
    const setup = resolveAiSetup(env({ AI_PROVIDER: "openai", OPENAI_BASE_URL: "http://localhost:11434/v1/", AI_MODEL: "llama3.2" }));
    expect(setup.settings).toMatchObject({ provider: "openai", model: "llama3.2", baseURL: "http://localhost:11434/v1" });
    expect(setup.settings?.apiKey).toBeTruthy();
    expect(setup.settings?.maxTokens).toBeUndefined();
    expect(createProvider(setup.settings)).toBeInstanceOf(OpenAiCompatibleProvider);
  });

  it("needs a key for a remote OpenAI-compatible server", () => {
    const setup = resolveAiSetup(env({ AI_PROVIDER: "openai", OPENAI_BASE_URL: "https://api.groq.com/openai/v1", AI_MODEL: "llama-3.3-70b-versatile" }));
    expect(setup.settings).toBeNull();
    expect(setup.problem).toMatch(/OPENAI_API_KEY/);
  });

  it("needs a model name for OpenAI-compatible providers", () => {
    const setup = resolveAiSetup(env({ AI_PROVIDER: "openai", OPENAI_API_KEY: "sk-test" }));
    expect(setup.settings).toBeNull();
    expect(setup.problem).toMatch(/AI_MODEL/);
  });

  it("reports a bad base URL instead of throwing", () => {
    const setup = resolveAiSetup(env({ AI_PROVIDER: "openai", OPENAI_API_KEY: "k", AI_MODEL: "m", OPENAI_BASE_URL: "not a url" }));
    expect(setup.settings).toBeNull();
    expect(setup.problem).toMatch(/OPENAI_BASE_URL/);
  });

  it("reports an unknown provider", () => {
    const setup = resolveAiSetup(env({ AI_PROVIDER: "mistral" }));
    expect(setup.settings).toBeNull();
    expect(setup.problem).toMatch(/ollama, anthropic, openai or none/);
  });

  it("lets vision be turned off for text-only models", () => {
    const setup = resolveAiSetup(env({ AI_PROVIDER: "openai", OPENAI_API_KEY: "k", AI_MODEL: "m", AI_VISION: "false" }));
    expect(setup.settings?.vision).toBe(false);
  });

  it("never puts a key in the status", () => {
    const e = env({ AI_PROVIDER: "anthropic", ANTHROPIC_API_KEY: "sk-secret-value" });
    const status = aiStatus(resolveAiSetup(e), e);
    expect(JSON.stringify(status)).not.toContain("sk-secret-value");
    expect(status).toMatchObject({ configured: true, provider: "anthropic", model: DEFAULT_ANTHROPIC_MODEL, limit: { requests: 30, windowSeconds: 600 } });
  });
});

describe("the models the Prompt Playground may offer", () => {
  const ollama = { settings: { provider: "ollama" as const, model: "a", apiKey: "ollama", vision: false }, model: "a" };
  const paid = { settings: { provider: "openai" as const, model: "gpt-cheap", apiKey: "k", vision: false }, model: "gpt-cheap" };

  it("is nothing while AI is off", () => {
    expect(playableModels({ settings: null, model: null }, { AI_PLAYGROUND_MODELS: "x", AI_EMBEDDING_MODEL: "" }, ["y"])).toEqual([]);
  });

  it("with Ollama, is whatever's pulled, the server's own first", () => {
    expect(playableModels(ollama, { AI_PLAYGROUND_MODELS: "", AI_EMBEDDING_MODEL: "" }, ["b", "a", "c"])).toEqual(["a", "b", "c"]);
  });

  it("leaves out what only makes embeddings", () => {
    expect(playableModels(ollama, { AI_PLAYGROUND_MODELS: "", AI_EMBEDDING_MODEL: "minilm" }, ["a", "nomic-embed-text:latest", "minilm"])).toEqual(["a"]);
  });

  it("with a paid provider, is only what the owner named", () => {
    expect(playableModels(paid, { AI_PLAYGROUND_MODELS: "", AI_EMBEDDING_MODEL: "" }, ["costly"])).toEqual(["gpt-cheap"]);
    expect(playableModels(paid, { AI_PLAYGROUND_MODELS: " gpt-other , gpt-cheap ,", AI_EMBEDDING_MODEL: "" }, ["costly"])).toEqual(["gpt-cheap", "gpt-other"]);
  });

  it("finds the embedding model: the one named, or with Ollama, one that says so", () => {
    expect(embeddingModelOf(ollama, { AI_EMBEDDING_MODEL: "named" }, ["nomic-embed-text"])).toBe("named");
    expect(embeddingModelOf(ollama, { AI_EMBEDDING_MODEL: "" }, ["a", "nomic-embed-text"])).toBe("nomic-embed-text");
    expect(embeddingModelOf(ollama, { AI_EMBEDDING_MODEL: "" }, ["a"])).toBeNull();
    expect(embeddingModelOf(paid, { AI_EMBEDDING_MODEL: "" }, ["x-embed"])).toBeNull();
    expect(embeddingModelOf(paid, { AI_EMBEDDING_MODEL: "text-embedding-3-small" }, [])).toBe("text-embedding-3-small");
    expect(embeddingModelOf({ settings: null }, { AI_EMBEDDING_MODEL: "x" }, [])).toBeNull();
  });
});
