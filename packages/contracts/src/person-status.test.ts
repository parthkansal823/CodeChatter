import { describe, expect, it } from "vitest";

import { AVAILABLE, isPlain, isQuiet, STATUS_MESSAGE_MAX, StatusInput, statusNow, type PersonStatus } from "./person-status.js";

const soon = () => new Date(Date.now() + 3600_000).toISOString();
const chosen = (status: Partial<PersonStatus>): PersonStatus => ({ kind: "available", message: "", until: null, idle: false, quiet: null, ...status });

describe("StatusInput", () => {
  it("takes a kind, with or without words and an end", () => {
    expect(StatusInput.parse({ kind: "dnd" })).toEqual({ kind: "dnd", message: "", until: null });
    const until = soon();
    expect(StatusInput.parse({ kind: "busy", message: "  📞 In a\nmeeting ", until })).toEqual({ kind: "busy", message: "📞 In a meeting", until });
  });

  it("counts an emoji as one, and refuses a longer message rather than cutting it", () => {
    expect(StatusInput.parse({ kind: "busy", message: "🍕".repeat(STATUS_MESSAGE_MAX) }).message).toHaveLength(STATUS_MESSAGE_MAX * 2);
    expect(StatusInput.safeParse({ kind: "busy", message: "🍕".repeat(STATUS_MESSAGE_MAX + 1) }).success).toBe(false);
  });

  it("leaves out characters that turn the text around or break the line", () => {
    expect(StatusInput.parse({ kind: "busy", message: "a\u202Eb\u0000c\u2028d\u2066e" }).message).toBe("a b c d e");
  });

  it("refuses an end that has passed, is too far off or isn't a time, and a status of its own making", () => {
    for (const until of [new Date(Date.now() - 1000).toISOString(), new Date(Date.now() + 400 * 24 * 3600_000).toISOString(), "tomorrow", 5])
      expect(StatusInput.safeParse({ kind: "busy", until }).success).toBe(false);
    expect(StatusInput.safeParse({ kind: "offline" }).success).toBe(false);
    expect(StatusInput.safeParse({ kind: "busy", idle: true }).success).toBe(false);
  });
});

describe("statusNow", () => {
  const at = Date.parse("2026-12-28T12:00:00Z");

  it("is what was chosen until its end, and Available from that moment", () => {
    const status = chosen({ kind: "busy", message: "In a meeting", until: "2026-12-28T12:00:00Z" });
    expect(statusNow(status, at - 1)).toEqual({ kind: "busy", message: "In a meeting", until: "2026-12-28T12:00:00Z" });
    expect(statusNow(status, at)).toEqual(AVAILABLE);
  });

  it("is Away by itself for someone who chose nothing, and never instead of what they chose", () => {
    expect(statusNow(chosen({ idle: true }), at).kind).toBe("away");
    expect(statusNow(chosen({ idle: true, message: "From Pune this week" }), at)).toEqual({ kind: "away", message: "From Pune this week", until: null });
    expect(statusNow(chosen({ kind: "dnd", idle: true }), at).kind).toBe("dnd");
    expect(statusNow(chosen({ kind: "busy", idle: true, until: "2026-12-28T11:00:00Z" }), at).kind).toBe("away");
  });

  it("is Do not disturb at their quiet times, with their words, until those are over or what they chose is", () => {
    const quiet = { from: "2026-12-28T12:00:00Z", until: "2026-12-29T02:00:00Z" };
    expect(statusNow(chosen({ quiet }), at - 1)).toEqual(AVAILABLE);
    expect(statusNow(chosen({ quiet, idle: true, message: "From Pune this week" }), at)).toEqual({ kind: "dnd", message: "From Pune this week", until: quiet.until });
    expect(statusNow(chosen({ quiet, kind: "busy" }), at).kind).toBe("dnd");
    expect(statusNow(chosen({ quiet }), Date.parse(quiet.until))).toEqual(AVAILABLE);
    expect(statusNow(chosen({ quiet, kind: "dnd", until: "2026-12-28T13:00:00Z" }), at).until).toBe(quiet.until);
    expect(statusNow(chosen({ quiet, kind: "dnd", until: "2027-01-02T00:00:00Z" }), at).until).toBe("2027-01-02T00:00:00Z");
    expect(statusNow(chosen({ quiet, kind: "dnd" }), at).until).toBe(null);
  });

  it("leaves Away they chose, but it's quiet all the same", () => {
    const away = chosen({ kind: "away", message: "On holiday", quiet: { from: "2026-12-28T12:00:00Z", until: "2026-12-29T02:00:00Z" } });
    expect(statusNow(away, at)).toEqual({ kind: "away", message: "On holiday", until: null });
    expect([isQuiet(away, at - 1), isQuiet(away, at), isQuiet(chosen({ kind: "dnd" }), at), isQuiet(chosen({ kind: "busy" }), at), isQuiet(undefined, at)]).toEqual([false, true, true, false, false]);
  });

  it("is plain Available for someone nothing is known about", () => {
    expect(isPlain(statusNow(undefined))).toBe(true);
    expect(isPlain(statusNow(chosen({ message: "From Pune this week" })))).toBe(false);
  });
});
