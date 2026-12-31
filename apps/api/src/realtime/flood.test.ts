import { describe, expect, it, vi } from "vitest";

import { endFloods } from "./flood.js";

function connection() {
  let clock = 0;
  let check: ((message: unknown[], next: () => void) => void) | null = null;
  const socket = { use: (given: typeof check) => void (check = given), disconnect: vi.fn() };
  const ended = vi.fn();
  endFloods(socket as never, ended, () => clock);
  /** Sends that many, and says how many came through. */
  const send = (count: number) => {
    const next = vi.fn();
    for (let i = 0; i < count; i += 1) check!(["chat:send"], next);
    return next.mock.calls.length;
  };
  return { socket, ended, send, wait: (ms: number) => (clock += ms) };
}

describe("a connection that sends without stopping", () => {
  it("is ended, once, and nothing more of it is worked through", () => {
    const { socket, ended, send } = connection();
    expect(send(20_000)).toBe(5000);
    expect(socket.disconnect).toHaveBeenCalledExactlyOnceWith(true);
    expect(ended).toHaveBeenCalledOnce();
  });

  it("isn't one that's only busy", () => {
    const { socket, send, wait } = connection();
    for (let i = 0; i < 20; i += 1) {
      expect(send(4000)).toBe(4000);
      wait(10_001);
    }
    expect(socket.disconnect).not.toHaveBeenCalled();
  });
});
