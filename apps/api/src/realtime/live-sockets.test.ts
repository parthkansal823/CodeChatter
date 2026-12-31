import type { RoomRole } from "@codechatter/contracts";
import { describe, expect, it, vi } from "vitest";

import type { RoomsService } from "../rooms/rooms.service.js";
import { LiveSockets } from "./live-sockets.js";

/** LiveSockets over a room where these people have these roles; anyone else is refused. */
function setup(roles: Record<string, RoomRole>) {
  const require = vi.fn(async (_roomId: string, userId: string) => {
    const role = roles[userId];
    if (!role) throw new Error("no access");
    return { role };
  });
  return { live: new LiveSockets({ require } as unknown as RoomsService), require };
}

describe("LiveSockets", () => {
  it("closes only the signed-out session's sockets, in every room", () => {
    const { live } = setup({});
    const [here, there, otherDevice, told] = [vi.fn(), vi.fn(), vi.fn(), vi.fn()];
    live.onSessionEnded(told);
    live.watch("ROOM01", "ana", () => true, here, "session-a");
    live.watch("ROOM02", "ana", () => true, there, "session-a");
    live.watch("ROOM01", "ana", () => true, otherDevice, "session-b");
    live.sessionEnded("session-a");
    expect(here).toHaveBeenCalledOnce();
    expect(there).toHaveBeenCalledOnce();
    expect(otherDevice).not.toHaveBeenCalled();
    expect(told).toHaveBeenCalledExactlyOnceWith("session-a");
  });

  it("closes a socket whose person has lost access", async () => {
    const { live } = setup({});
    const close = vi.fn();
    live.watch("ROOM01", "ana", () => true, close, "session-ana");
    await live.recheck({ roomId: "ROOM01" });
    expect(close).toHaveBeenCalledOnce();
  });

  it("closes a socket their new role doesn't cover, and keeps one it does", async () => {
    const { live } = setup({ ana: "viewer" });
    const terminal = vi.fn();
    const debuggerWatch = vi.fn();
    live.watch("ROOM01", "ana", (role) => role === "editor", terminal, "session-ana");
    live.watch("ROOM01", "ana", () => true, debuggerWatch, "session-ana");
    await live.recheck({ roomId: "ROOM01", userId: "ana" });
    expect(terminal).toHaveBeenCalledOnce();
    expect(debuggerWatch).not.toHaveBeenCalled();
  });

  it("asks only about the person named, and only in that room", async () => {
    const { live, require } = setup({ ana: "viewer", ben: "editor" });
    const ana = vi.fn();
    const ben = vi.fn();
    const elsewhere = vi.fn();
    live.watch("ROOM01", "ana", () => false, ana, "session-ana");
    live.watch("ROOM01", "ben", () => false, ben, "session-ben");
    live.watch("ROOM02", "ana", () => false, elsewhere, "session-ana");
    await live.recheck({ roomId: "ROOM01", userId: "ana" });
    expect(ana).toHaveBeenCalledOnce();
    expect(ben).not.toHaveBeenCalled();
    expect(elsewhere).not.toHaveBeenCalled();
    expect(require).toHaveBeenCalledTimes(1);
  });

  it("asks again about a socket that starts just after a change: its rights were read before it", async () => {
    const { live } = setup({ ben: "viewer" });
    await live.recheck({ roomId: "ROOM01", userId: "ana" });
    await live.recheck({ roomId: "ROOM02" });
    const [gone, wholeRoom, kept] = [vi.fn(), vi.fn(), vi.fn()];
    live.watch("ROOM01", "ana", () => true, gone, "session-ana");
    live.watch("ROOM02", "ana", () => true, wholeRoom, "session-ana");
    live.watch("ROOM02", "ben", () => true, kept, "session-ben");
    await vi.waitFor(() => expect(gone).toHaveBeenCalledOnce());
    expect(wholeRoom).toHaveBeenCalledOnce();
    expect(kept).not.toHaveBeenCalled();
  });

  it("closes a socket whose sign-in ended while it was starting", async () => {
    const { live } = setup({ ana: "editor" });
    live.sessionEnded("session-a");
    const [gone, kept] = [vi.fn(), vi.fn()];
    live.watch("ROOM01", "ana", () => true, gone, "session-a");
    live.watch("ROOM01", "ana", () => true, kept, "session-b");
    // Not before whoever asked has it: they stop watching in what this calls.
    expect(gone).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(gone).toHaveBeenCalledOnce());
    expect(kept).not.toHaveBeenCalled();
  });

  it("asks nothing about a room that hasn't changed", async () => {
    const { live, require } = setup({ ana: "editor" });
    await live.recheck({ roomId: "ROOM02", userId: "ana" });
    await live.recheck({ roomId: "ROOM01", userId: "ben" });
    live.watch("ROOM01", "ana", () => true, vi.fn(), "session-a");
    await Promise.resolve();
    expect(require).not.toHaveBeenCalled();
    expect(live.changedLately("ROOM01", "ana")).toBe(false);
    expect(live.changedLately("ROOM02", "ana")).toBe(true);
  });

  it("forgets a socket once it's closed", async () => {
    const { live, require } = setup({});
    const close = vi.fn();
    const stop = live.watch("ROOM01", "ana", () => true, close, "session-ana");
    stop();
    await live.recheck({ roomId: "ROOM01" });
    expect(close).not.toHaveBeenCalled();
    expect(require).not.toHaveBeenCalled();
  });

  it("tells whatever else remembers an answer", async () => {
    const { live } = setup({});
    const heard = vi.fn();
    live.onChange(heard);
    await live.recheck({ roomId: "ROOM01", userId: "ana" });
    expect(heard).toHaveBeenCalledWith({ roomId: "ROOM01", userId: "ana" });
  });
});
