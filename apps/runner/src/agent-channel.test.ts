import { PassThrough, type Writable } from "node:stream";

import type { AgentEvent } from "@codechatter/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AgentChannel } from "./agent-channel.js";

/** An agent on the other end of the stream: what it was sent, and a way for it to speak. */
function connect() {
  const stream = new PassThrough();
  const sent: Array<Record<string, unknown>> = [];
  vi.spyOn(stream, "write").mockImplementation(((line: string) => (sent.push(JSON.parse(line)), true)) as never);
  let out!: Writable;
  const events: AgentEvent[] = [];
  const channel = new AgentChannel(stream, (stdout) => (out = stdout), (event) => events.push(event));
  const say = async (text: string | object) => {
    out.write(typeof text === "string" ? text : `${JSON.stringify(text)}\n`);
    await new Promise((resolve) => setImmediate(resolve));
  };
  return { stream, sent, events, channel, say };
}

beforeEach(() => void vi.spyOn(console, "warn").mockImplementation(() => undefined));
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the channel to the sandbox's agent", () => {
  it("matches answers to requests by id, whatever order they come in", async () => {
    const { channel, sent, say } = connect();
    const first = channel.request({ op: "mkdir", path: "a" });
    const second = channel.request({ op: "mkdir", path: "b" });
    expect(sent.map(({ id, path }) => [id, path])).toEqual([[1, "a"], [2, "b"]]);
    const refused = expect(second).rejects.toThrow("EACCES");
    await say({ ev: "error", id: 2, message: "EACCES" });
    await say({ ev: "ok", id: 1 });
    await refused;
    await expect(first).resolves.toBeUndefined();
  });

  it("puts back together lines that come in pieces, or several at once", async () => {
    const { events, say } = connect();
    const event = { ev: "change", path: "é.txt", content: "one\ntwo" };
    const line = `${JSON.stringify(event)}\n`;
    await say(line.slice(0, 9));
    await say(line.slice(9, 20));
    expect(events).toEqual([]);
    await say(`${line.slice(20)}${line}\n${line.slice(0, 5)}`);
    expect(events).toEqual([event, event]);
    await say(line.slice(5));
    expect(events).toHaveLength(3);
  });

  it("carries on after a line that isn't JSON", async () => {
    const { events, say } = connect();
    await say(`Killed\n${JSON.stringify({ ev: "change", path: "a", content: "" })}\n`);
    expect(events).toHaveLength(1);
  });

  it("gives up on an agent that doesn't answer, and ignores it answering late", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { channel, events, say } = connect();
    const late = expect(channel.request({ op: "mkdir", path: "a" }, 1000)).rejects.toThrow("timed out on mkdir");
    vi.advanceTimersByTime(1000);
    await late;
    await say({ ev: "error", id: 1, message: "late" });
    expect(events).toEqual([]);
    expect(channel.alive).toBe(true);
  });

  it("fails everything that's waiting when the agent goes, once, and takes nothing after", async () => {
    const { channel, stream, sent } = connect();
    const closed = vi.fn();
    channel.onClose(closed);
    const waiting = [channel.waitReady(5000), channel.request({ op: "mkdir", path: "a" })].map((promise) => expect(promise).rejects.toThrow("agent stream"));
    stream.destroy();
    await Promise.all(waiting);
    channel.close();
    expect(closed).toHaveBeenCalledTimes(1);
    expect(channel.alive).toBe(false);
    const before = sent.length;
    await expect(channel.request({ op: "mkdir", path: "b" })).rejects.toThrow("not connected");
    expect(sent).toHaveLength(before);
  });

  it("is ready when the agent says so, and not before", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const ready = connect();
    const soon = ready.channel.waitReady(5000);
    await ready.say({ ev: "ready" });
    await expect(soon).resolves.toBeUndefined();
    const never = expect(connect().channel.waitReady(5000)).rejects.toThrow("did not start");
    vi.advanceTimersByTime(5000);
    await never;
  });
});
