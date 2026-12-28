/**
 * The Model Context Protocol's server side, as far as CodeChatter needs it: JSON-RPC over Streamable HTTP with no session and no
 * stream, so any API instance can answer any call. Which tools there are, and what they do, is agent-tools.ts.
 */
import { z } from "zod";

/** Newest first: what a client is answered with when it asks for one we don't know. */
export const MCP_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"] as const;
/** Only 2025-03-26 has batches. */
const MAX_BATCH = 20;

export type McpTool = { name: string; title: string; description: string; inputSchema: Record<string, unknown>; annotations: Record<string, boolean> };
/** `note`: something to know about the text, said beside it so the text stays as it is. */
export type McpResult = { ok: boolean; text: string; note?: string | undefined };
export type McpServer = { name: string; version: string; instructions: string; tools: () => McpTool[]; call: (name: string, input: unknown) => Promise<McpResult> };

const Id = z.union([z.string().max(200), z.number()]);
const Message = z.object({ jsonrpc: z.literal("2.0"), id: Id.optional(), method: z.string().max(200), params: z.record(z.string(), z.unknown()).optional() });
const Answer = z.object({ jsonrpc: z.literal("2.0"), id: Id, result: z.unknown().optional(), error: z.unknown().optional() });

type Reply = { jsonrpc: "2.0"; id: string | number | null } & ({ result: unknown } | { error: { code: number; message: string } });
const failed = (id: string | number | null, code: number, message: string): Reply => ({ jsonrpc: "2.0", id, error: { code, message } });

async function one(server: McpServer, raw: unknown): Promise<Reply | null> {
  const parsed = Message.safeParse(raw);
  if (!parsed.success) {
    // An answer to something we asked: we ask nothing, so there's nothing to do with it.
    if (Answer.safeParse(raw).success && !("method" in (raw as object))) return null;
    return failed(null, -32600, "That isn't a JSON-RPC 2.0 request.");
  }
  const { id, method, params = {} } = parsed.data;
  // A notification: heard, and never answered.
  if (id === undefined) return null;
  const done = (result: unknown): Reply => ({ jsonrpc: "2.0", id, result });
  if (method === "initialize") {
    const asked = params.protocolVersion;
    return done({
      protocolVersion: MCP_VERSIONS.find((version) => version === asked) ?? MCP_VERSIONS[0],
      capabilities: { tools: {} },
      serverInfo: { name: server.name, title: "CodeChatter", version: server.version },
      instructions: server.instructions,
    });
  }
  if (method === "ping") return done({});
  if (method === "tools/list") return done({ tools: server.tools() });
  if (method === "tools/call") {
    const { name } = params;
    if (typeof name !== "string" || !server.tools().some((tool) => tool.name === name)) return failed(id, -32602, `There's no tool called ${String(name).slice(0, 100)}, or this token may not use it.`);
    const { ok, text, note } = await server.call(name, params.arguments ?? {});
    return done({ content: [{ type: "text", text }, ...(note ? [{ type: "text", text: note }] : [])], isError: !ok });
  }
  return failed(id, -32601, `${method} isn't something this server does.`);
}

/** The answer to a POST's body, or null when there's nothing to say (202). */
export async function answerMcp(server: McpServer, body: unknown): Promise<Reply | Reply[] | null> {
  if (!Array.isArray(body)) return one(server, body);
  if (body.length === 0 || body.length > MAX_BATCH) return failed(null, -32600, `Send between 1 and ${MAX_BATCH} requests at a time.`);
  const replies: Reply[] = [];
  // In turn: a batch can write a file and then read it.
  for (const message of body) {
    const reply = await one(server, message);
    if (reply) replies.push(reply);
  }
  return replies.length ? replies : null;
}
