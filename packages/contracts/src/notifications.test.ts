import { describe, expect, it } from "vitest";

import { mentionedIn, notificationPath, notificationText } from "./notifications.js";

const people = [
  { id: "1", name: "Ana" },
  { id: "2", name: "Anabel" },
  { id: "3", name: "Ben Ruiz" },
];

describe("mentionedIn", () => {
  it("finds people by their shown name, any case, with spaces", () => {
    expect(mentionedIn("@ana can you look?", people).map((p) => p.id)).toEqual(["1"]);
    expect(mentionedIn("ping @ANABEL and @ben ruiz.", people).map((p) => p.id)).toEqual(["2", "3"]);
  });

  it("doesn't take an email address or a longer word for a mention", () => {
    expect(mentionedIn("mail ana@ana.dev", people)).toEqual([]);
    expect(mentionedIn("@anas are here", people)).toEqual([]);
    expect(mentionedIn("no mentions", people)).toEqual([]);
  });
});

describe("notificationText", () => {
  it("says when an unused room goes, and what to do about it", () => {
    const room = { id: "ABC123", name: "Team playground" };
    expect(notificationText({ type: "room.unused", actor: null, room, payload: { date: "2027-01-10" } })).toBe("Nobody has used Team playground for a long time, so it will be deleted after 10 January 2027. Open it to keep it.");
  });
});

describe("notificationPath", () => {
  const room = { id: "ABC123", name: "Team playground" };
  it("goes to the room, the usage page, or nowhere when you're out", () => {
    expect(notificationPath({ type: "mention", room })).toBe("/rooms/ABC123");
    expect(notificationPath({ type: "room.removed", room })).toBeNull();
    expect(notificationPath({ type: "mention", room: null })).toBeNull();
    expect(notificationPath({ type: "org.ai-budget", room: null })).toBe("/settings/usage");
    expect(notificationPath({ type: "org.sandbox-hours", room: null })).toBe("/settings/usage");
    // Opening it is what keeps it.
    expect(notificationPath({ type: "room.unused", room })).toBe("/rooms/ABC123");
  });
  it("says how far an organisation's AI budget has gone", () => {
    const say = (percent: number) => notificationText({ type: "org.ai-budget", actor: null, room: null, payload: { organisation: "Acme", percent } });
    expect(say(80)).toBe("Acme has used 80% of this month's AI tokens. The AI stops at 100%.");
    expect(say(100)).toMatch(/^Acme has used all .* has stopped/);
  });
  it("and its sandbox hours", () => {
    const say = (percent: number) => notificationText({ type: "org.sandbox-hours", actor: null, room: null, payload: { organisation: "Acme", percent } });
    expect(say(80)).toBe("Acme has used 80% of this month's sandbox hours. Stopped sandboxes can't start again after 100%.");
    expect(say(100)).toMatch(/^Acme has used all .* can't start again\. Raise the limit/);
  });
});

describe("notificationText", () => {
  it("says what happened, where", () => {
    const actor = { id: "1", name: "Ana", image: null };
    const room = { id: "TEAM22", name: "Team playground" };
    expect(notificationText({ type: "mention", actor, room, payload: { excerpt: "@Ben look" } })).toBe("Ana mentioned you in Team playground: “@Ben look”");
    expect(notificationText({ type: "mention", actor: null, room, payload: { excerpt: "@Ben it failed", by: "An automation" } })).toBe("An automation mentioned you in Team playground: “@Ben it failed”");
    expect(notificationText({ type: "comment.reply", actor, room, payload: { path: "app.py", line: 4, excerpt: "done" } })).toBe(
      "Ana replied on app.py:4 in Team playground: “done”",
    );
    expect(notificationText({ type: "room.requested", actor: null, room, payload: {} })).toBe("Someone asked to join Team playground");
    expect(notificationText({ type: "room.approved", actor, room, payload: { role: "editor" } })).toBe("Ana let you into Team playground as editor");
    expect(notificationText({ type: "room.declined", actor, room, payload: {} })).toBe("Ana declined your request to join Team playground");
    expect(notificationText({ type: "room.removed", actor, room, payload: {} })).toBe("Ana removed you from Team playground");
    expect(notificationText({ type: "room.role", actor, room, payload: { role: "viewer" } })).toBe("Ana made you viewer in Team playground");
    expect(notificationText({ type: "room.handed", actor, room, payload: { organisation: "Acme", rooms: 1 } })).toBe("Ana left Acme. Nobody else ran Team playground, so it's yours now.");
    expect(notificationText({ type: "room.handed", actor, room, payload: { organisation: "Acme", rooms: 3 } })).toBe("Ana left Acme. 3 rooms had nobody else to run them, so they're yours now.");
    expect(notificationPath({ type: "room.handed", room, payload: { rooms: 1 } })).toBe(`/rooms/${room.id}`);
    expect(notificationPath({ type: "room.handed", room, payload: { rooms: 3 } })).toBe("/dashboard");
  });
});
