/** An organisation's own account: called with its own key at its own provider's address, whatever this server's environment says. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { embeddingModelOf, orgAiSetup, playableModels } from "./ai.config.js";
import { upstreamFailure } from "./gateway.js";
import { createProvider, describeAiError, logDetail } from "./providers.js";
import { nothingToHide } from "./secret-shield.js";

const KEY = "org-secret-key-1234";
const own = { provider: "openai" as const, baseUrl: null, model: "their-model", completeModel: "their-quick-model", vision: true };
const env = { AI_MAX_TOKENS: undefined };
const never = vi.fn(async () => {
  throw new Error("the checked fetch isn't for this one");
}) as unknown as typeof fetch;

/** The address and headers a question would go out with. */
async function sent(setup: ReturnType<typeof orgAiSetup>) {
  const calls: { url: string; headers: Headers }[] = [];
  const settings = { ...setup.settings!, own: { fetch: (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), headers: new Headers(init?.headers) });
    return new Response(JSON.stringify({ error: { message: `no such key ${KEY}` } }), { status: 401, headers: { "content-type": "application/json" } });
  }) as typeof fetch } };
  let error: unknown;
  try {
    for await (const _ of createProvider(settings)!.stream(nothingToHide({ system: "", messages: [{ role: "user", content: "hi" }] }), AbortSignal.timeout(5_000)));
  } catch (caught) {
    error = caught;
  }
  return { ...calls[0]!, count: calls.length, logged: logDetail(error, settings), message: describeAiError(error, settings, false) };
}

// What a server that uses a company's proxy, or another account, has in its environment. The SDKs read these by themselves.
const SERVERS = { ANTHROPIC_BASE_URL: "https://servers-proxy.example", ANTHROPIC_AUTH_TOKEN: "servers-token", ANTHROPIC_API_KEY: "servers-key", OPENAI_BASE_URL: "https://servers-proxy.example/v1", OPENAI_API_KEY: "servers-key", OPENAI_ORG_ID: "servers-org", OPENAI_PROJECT_ID: "servers-project", OPENAI_CUSTOM_HEADERS: "Authorization: Bearer servers-key\nx-proxy: servers-proxy-key", ANTHROPIC_CUSTOM_HEADERS: "x-api-key: servers-key\nx-proxy: servers-proxy-key" };
beforeEach(() => {
  for (const [name, value] of Object.entries(SERVERS)) vi.stubEnv(name, value);
});
afterEach(() => vi.unstubAllEnvs());

describe("an organisation's own account", () => {
  it("goes to OpenAI itself, without the server's address, organisation or project", async () => {
    const { url, headers, count } = await sent(orgAiSetup(own, KEY, env, never));
    expect(url).toBe("https://api.openai.com/v1/chat/completions");
    expect(headers.get("authorization")).toBe(`Bearer ${KEY}`);
    expect([headers.get("openai-organization"), headers.get("openai-project")]).toEqual([null, null]);
    expect(count).toBe(1);
  });

  it("takes none of the headers the server adds to its own requests, and leaves them set for those", async () => {
    for (const provider of ["openai", "anthropic"] as const) {
      const { headers } = await sent(orgAiSetup({ ...own, provider }, KEY, env, never));
      expect(headers.get("x-proxy")).toBeNull();
      expect(JSON.stringify([...headers])).not.toContain("servers-");
    }
    expect([process.env.OPENAI_CUSTOM_HEADERS, process.env.ANTHROPIC_CUSTOM_HEADERS]).toEqual([SERVERS.OPENAI_CUSTOM_HEADERS, SERVERS.ANTHROPIC_CUSTOM_HEADERS]);
  });

  it("keeps the key, and a very long answer, out of the server's log", async () => {
    const { logged } = await sent(orgAiSetup(own, KEY, env, never));
    expect(logged).toContain("no such key [key]");
    expect(logDetail(new Error("x".repeat(9_000)), { apiKey: KEY })).toHaveLength(300);
  });

  it("notices a web page answering in a model's place", async () => {
    const page = (async () => new Response("<html>hello</html>", { headers: { "content-type": "text/html" } })) as unknown as typeof fetch;
    const pieces = [];
    for await (const piece of createProvider({ ...orgAiSetup(own, KEY, env, never).settings!, own: { fetch: page } })!.stream(nothingToHide({ system: "", messages: [{ role: "user", content: "hi" }] }), AbortSignal.timeout(5_000))) pieces.push(piece);
    expect(pieces).toEqual([{ type: "stop", stop: "end", unfinished: true }]);
  });

  it("tells code in the room who can put a refused key right", () => {
    expect(upstreamFailure(401, {}, KEY, true).message).toMatch(/your organisation's key.*Settings, AI account/);
    expect(upstreamFailure(401, {}, KEY).message).toMatch(/server's owner/);
  });

  it("goes to Anthropic itself, without the server's address or token", async () => {
    const { url, headers } = await sent(orgAiSetup({ ...own, provider: "anthropic" }, KEY, env, never));
    expect(new URL(url).origin).toBe("https://api.anthropic.com");
    expect(headers.get("x-api-key")).toBe(KEY);
    expect(headers.get("authorization")).toBeNull();
  });

  it("goes to the address that was typed, through the fetch that checks it", async () => {
    const setup = orgAiSetup({ ...own, provider: "compatible", baseUrl: "https://api.example.com/v1" }, KEY, env, never);
    expect(setup.settings!.own!.fetch).toBe(never);
    expect((await sent(setup)).url).toBe("https://api.example.com/v1/chat/completions");
    expect(orgAiSetup(own, KEY, env, never).settings!.own!.fetch).not.toBe(never);
  });

  it("says who can put a refused key right, and never the key", async () => {
    const { message } = await sent(orgAiSetup({ ...own, provider: "compatible", baseUrl: "https://api.example.com/v1" }, KEY, env, never));
    expect(message).toMatch(/api\.example\.com rejected your organisation's API key.*Settings, AI account/);
    expect(message).not.toMatch(/org-secret|OPENAI_API_KEY|\.env/);
  });

  it("offers the models it named and no others, and finds code by words", () => {
    const setup = orgAiSetup(own, KEY, env, never);
    expect(playableModels(setup, { AI_PLAYGROUND_MODELS: "servers-other", AI_COMPLETE_MODEL: "servers-quick", AI_TASK_MODEL: "servers-task" } as never, ["pulled"])).toEqual(["their-model", "their-quick-model"]);
    expect(playableModels(orgAiSetup({ ...own, completeModel: null }, KEY, env, never), {} as never, [])).toEqual(["their-model"]);
    expect(embeddingModelOf(setup, { AI_EMBEDDING_MODEL: "servers-embedding" } as never, ["nomic-embed-text"])).toBeNull();
  });

  it("is off, saying what to do, when its key can't be opened any more", () => {
    const setup = orgAiSetup(own, null, env, never);
    expect(setup).toMatchObject({ settings: null, problem: expect.stringMatching(/enter it again in Settings, AI account/) });
    expect(createProvider(setup.settings)).toBeNull();
  });
});
