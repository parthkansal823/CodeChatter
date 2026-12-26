import { describe, expect, it, vi } from "vitest";

import { answerMcp, MCP_VERSIONS, type McpServer } from "./mcp.js";

const call = vi.fn(async (name: string, input: unknown) => ({ ok: name !== "breaks", text: JSON.stringify(input) }));
const tool = (name: string) => ({ name, title: name, description: name, inputSchema: { type: "object" }, annotations: { readOnlyHint: true } });
const server: McpServer = { name: "codechatter", version: "2", instructions: "Hello.", tools: () => [tool("reads"), tool("breaks")], call };
const ask = (method: string, params?: unknown, id: number | undefined = 1) => answerMcp(server, { jsonrpc: "2.0", ...(id !== undefined && { id }), method, ...(params !== undefined && { params }) });

describe("the protocol", () => {
  it("agrees on the client's version when it knows it, and offers its own when it doesn't", async () => {
    for (const version of MCP_VERSIONS) expect(await ask("initialize", { protocolVersion: version })).toMatchObject({ id: 1, result: { protocolVersion: version, serverInfo: { name: "codechatter" }, capabilities: { tools: {} } } });
    expect(await ask("initialize", { protocolVersion: "1999-01-01" })).toMatchObject({ result: { protocolVersion: MCP_VERSIONS[0] } });
  });

  it("lists tools, calls them, and tells the agent when one failed", async () => {
    expect(await ask("tools/list")).toMatchObject({ result: { tools: [{ name: "reads" }, { name: "breaks" }] } });
    expect(await ask("tools/call", { name: "reads", arguments: { a: 1 } })).toEqual({ jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: '{"a":1}' }], isError: false } });
    expect(await ask("tools/call", { name: "breaks" })).toMatchObject({ result: { isError: true } });
  });

  it("never calls a tool that isn't listed", async () => {
    call.mockClear();
    for (const name of ["other", "toString", undefined, 5]) expect(await ask("tools/call", { name })).toMatchObject({ error: { code: -32602 } });
    expect(call).not.toHaveBeenCalled();
  });

  it("says nothing to notifications and answers", async () => {
    expect(await answerMcp(server, { jsonrpc: "2.0", method: "notifications/initialized" })).toBeNull();
    expect(await answerMcp(server, { jsonrpc: "2.0", id: 4, result: {} })).toBeNull();
  });

  it("refuses what it doesn't know", async () => {
    expect(await ask("resources/list")).toMatchObject({ id: 1, error: { code: -32601 } });
    for (const body of [null, "x", {}, { jsonrpc: "1.0", id: 1, method: "ping" }, { jsonrpc: "2.0", id: {}, method: "ping" }]) expect(await answerMcp(server, body)).toMatchObject({ id: null, error: { code: -32600 } });
  });

  it("answers a batch in turn, and not an endless one", async () => {
    const ping = (id: number) => ({ jsonrpc: "2.0", id, method: "ping" });
    expect(await answerMcp(server, [ping(1), { jsonrpc: "2.0", method: "notifications/initialized" }, ping(2)])).toEqual([{ jsonrpc: "2.0", id: 1, result: {} }, { jsonrpc: "2.0", id: 2, result: {} }]);
    for (const batch of [[], Array(21).fill(ping(1))]) expect(await answerMcp(server, batch)).toMatchObject({ error: { code: -32600 } });
  });
});
