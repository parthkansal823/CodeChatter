/** Docker's attach as it is on a bad day: connections that never open, open late, or lose what's written to them. */
import { PassThrough, type Writable } from "node:stream";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AgentChannel } from "./agent-channel.js";
import { connectAgent } from "./agent-connect.js";

const LIMITS = { tries: 3, openMs: 30, readyMs: 30, answerMs: 30 };

/** One attach. `hears`: what's written reaches the agent. */
function connection({ hears = true } = {}) {
  const stream = new PassThrough();
  let out!: Writable;
  const channel = new AgentChannel(stream, (stdout) => (out = stdout), () => {});
  const say = (event: object) => out.write(`${JSON.stringify(event)}\n`);
  vi.spyOn(stream, "write").mockImplementation(((line: string) => {
    if (hears) say({ ev: "ok", id: (JSON.parse(line) as { id: number }).id });
    return true;
  }) as never);
  return { channel, stream, ready: () => say({ ev: "ready" }) };
}
const opens = (...channels: Array<AgentChannel | Promise<AgentChannel>>) => vi.fn(async () => channels.shift()!);
const never = new Promise<AgentChannel>(() => {});

beforeEach(() => void vi.spyOn(console, "warn").mockImplementation(() => undefined));
afterEach(() => vi.restoreAllMocks());

describe("connecting to a sandbox's agent", () => {
  it("starts the container once attached, and gives a connection the agent answered on", async () => {
    const good = connection();
    const start = vi.fn(async () => good.ready());
    const again = vi.fn();
    expect(await connectAgent(opens(good.channel), start, again, LIMITS)).toBe(good.channel);
    expect([start.mock.calls.length, again.mock.calls.length, good.channel.alive]).toEqual([1, 0, true]);
  });

  it("tries again when Docker never answers, before the container is started", async () => {
    const good = connection();
    const start = vi.fn(async () => good.ready());
    expect(await connectAgent(opens(never, good.channel), start, undefined, LIMITS)).toBe(good.channel);
    expect(start).toHaveBeenCalledTimes(1);
  });

  it("closes a connection that opens too late", async () => {
    const good = connection();
    const slow = connection();
    let arrive = (_: AgentChannel) => {};
    const late = new Promise<AgentChannel>((resolve) => (arrive = resolve));
    await connectAgent(opens(late, good.channel), null, undefined, LIMITS);
    arrive(slow.channel);
    await vi.waitFor(() => expect(slow.channel.alive).toBe(false));
    expect(good.channel.alive).toBe(true);
  });

  it("uses another when what's written is lost, without starting the container twice", async () => {
    const deaf = connection({ hears: false });
    const good = connection();
    const start = vi.fn(async () => deaf.ready());
    const again = vi.fn();
    expect(await connectAgent(opens(deaf.channel, good.channel), start, again, LIMITS)).toBe(good.channel);
    expect(start).toHaveBeenCalledTimes(1);
    expect(again).toHaveBeenCalledExactlyOnceWith("sandbox agent timed out on ping");
    expect(deaf.channel.alive).toBe(false);
  });

  it("asks when the agent's ready never came, as that can be what was lost", async () => {
    const good = connection();
    expect(await connectAgent(opens(good.channel), async () => {}, undefined, LIMITS)).toBe(good.channel);
  });

  it("gives up after three, in words for whoever is waiting", async () => {
    const open = opens(never, connection({ hears: false }).channel, never);
    await expect(connectAgent(open, null, undefined, LIMITS)).rejects.toThrow("The sandbox isn't answering. Try again in a moment.");
    expect(open).toHaveBeenCalledTimes(3);
  });

  it("doesn't try again when the container can't start, or stops", async () => {
    const first = connection();
    const failed = opens(first.channel, connection().channel);
    await expect(connectAgent(failed, async () => Promise.reject(new Error("no space left on device")), undefined, LIMITS)).rejects.toThrow("no space left");
    expect([failed.mock.calls.length, first.channel.alive]).toEqual([1, false]);

    const dying = connection({ hears: false });
    const stopped = opens(dying.channel, connection().channel);
    await expect(connectAgent(stopped, async () => void dying.stream.destroy(), undefined, LIMITS)).rejects.toThrow("agent stream");
    expect(stopped).toHaveBeenCalledTimes(1);
  });
});
