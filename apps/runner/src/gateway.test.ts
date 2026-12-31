import { describe, expect, it } from "vitest";

import type { AgentChannel } from "./agent-channel.js";
import { GatewayHub } from "./gateway.js";

/** One request from inside the sandbox, as its agent passes it on, and what comes back. */
async function ask(line: string): Promise<{ answer: string; ms: number }> {
  let answer = "";
  let ended: () => void;
  const end = new Promise<void>((resolve) => (ended = resolve));
  const agent = {
    alive: true,
    send: (op: { op: string; b64?: string }, sent?: () => void) => {
      if (op.op === "gw_data") answer += Buffer.from(op.b64!, "base64").toString();
      if (op.op === "gw_close") ended();
      sent?.();
    },
  };
  const hub = new GatewayHub("ABC123", { apiUrl: "http://127.0.0.1:9", secret: "x".repeat(40) }, () => agent as unknown as AgentChannel);
  const started = performance.now();
  hub.handle({ ev: "gw_open", conn: 1 });
  hub.handle({ ev: "gw_data", conn: 1, b64: Buffer.from(`${line} HTTP/1.1\r\nHost: gateway\r\nConnection: close\r\n\r\n`).toString("base64") });
  await Promise.race([end, new Promise((resolve) => setTimeout(resolve, 1000))]);
  return { answer, ms: performance.now() - started };
}

describe("the AI gateway's addresses", () => {
  it("answers one that isn't an address at all", async () => {
    for (const path of ["//", "///?a", "http://", "/v1/nothing"]) expect((await ask(`GET ${path}`)).answer, path).toMatch(/^HTTP\/1\.1 404 /);
  });

  it("takes one with a slash after it, or a query", async () => {
    // Nothing listens for the API here: getting that far is the point.
    for (const path of ["/v1/models", "/v1/models/", "/v1/models?limit=1"]) expect((await ask(`GET ${path}`)).answer, path).toMatch(/^HTTP\/1\.1 502 /);
  });

  it("isn't held up by a very long one", async () => {
    const { answer, ms } = await ask(`GET ${"/".repeat(15_000)}x`);
    expect(answer).toMatch(/^HTTP\/1\.1 404 /);
    expect(ms).toBeLessThan(80);
  });
});
