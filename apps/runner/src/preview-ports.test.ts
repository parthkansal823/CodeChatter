/** When a port is looked at and when it isn't, with the sandbox stood in for. What the look itself finds is in test/preview-doors.e2e.mjs, on real programs. */
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PreviewPorts } from "./preview-ports.js";
import type { RoomSandbox } from "./sandbox.js";

/** A sandbox where looking prints `says`, one after another, the last for good. */
function sandbox(...says: string[]) {
  const exec = vi.fn(async () => {
    const stream = new PassThrough();
    const said = says.length > 1 ? says.shift()! : says[0]!;
    return { stream, demux: (out: PassThrough) => stream.on("data", (data) => out.write(data)).end(said), exitCode: async () => 0, running: async () => false };
  });
  return { exec, ports: new PreviewPorts({ exec } as unknown as RoomSandbox) };
}

beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"] }));
afterEach(() => void vi.useRealTimers());

describe("what listens on a port", () => {
  it("is looked for once, for everyone who asks at the same time and for a minute after", async () => {
    const { exec, ports } = sandbox("ours\n");
    expect(await Promise.all([ports.kind(1099), ports.kind(1099)])).toEqual(["ours", "ours"]);
    expect(await ports.kind(1099)).toBe("ours");
    expect(exec).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + 61_000);
    await ports.kind(1099);
    expect(exec).toHaveBeenCalledTimes(2);
  });

  it("is looked for again once something has started or stopped listening", async () => {
    const { ports } = sandbox("page\n", "debugger\n");
    expect(await ports.kind(3000)).toBe("page");
    ports.forget();
    expect(await ports.kind(3000)).toBe("debugger");
  });

  it("isn't remembered when it didn't answer, or nobody was there yet", async () => {
    const { ports } = sandbox("nobody\n", "busy\n", "page\n");
    expect([await ports.kind(3000), await ports.kind(3000), await ports.kind(3000)]).toEqual(["nobody", "busy", "page"]);
  });

  it("isn't guessed when looking fails, and the next one looks again", async () => {
    const { ports } = sandbox("", "Traceback (most recent call last):\n", "page\n");
    await expect(ports.kind(3000)).rejects.toThrow("exit code 0");
    await expect(ports.kind(3000)).rejects.toThrow();
    expect(await ports.kind(3000)).toBe("page");
  });
});
