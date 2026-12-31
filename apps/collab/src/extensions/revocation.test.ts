import assert from "node:assert/strict";
import { test } from "node:test";

import { ROOM_ACCESS_CHANNEL, roomAccessMessage, SESSION_ENDED_CHANNEL } from "@codechatter/contracts";
import { HocuspocusProvider, HocuspocusProviderWebsocket } from "@hocuspocus/provider";
import { Server, type Hocuspocus } from "@hocuspocus/server";
import { EventEmitter } from "node:events";

import { closeRoomConnections, closeSessionConnections, revocationExtension } from "./revocation.js";

function connection(userId: string | null = "ana") {
  const log: string[] = [];
  return { log, context: { userId }, close: () => log.push("detached"), webSocket: { close: (code: number) => log.push(`socket ${code}`) } };
}

test("closes the sockets of every document in the room, and nothing else", () => {
  const [files, notes, other] = [connection(), connection(), connection()];
  const documents = new Map([
    ["room:ABC234:files", { connections: new Map([[files, {}]]) }],
    ["room:ABC234:notes", { connections: new Map([[notes, {}]]) }],
    ["room:XYZ789:files", { connections: new Map([[other, {}]]) }],
  ]);
  const closed = closeRoomConnections({ documents } as unknown as Pick<Hocuspocus, "documents">, { roomId: "ABC234" });
  assert.deepEqual(closed, ["room:ABC234:files", "room:ABC234:notes"]);
  // The socket itself must close: detaching alone leaves the browser's editor silently stale.
  assert.deepEqual(files.log, ["detached", "socket 4205"]);
  assert.deepEqual(notes.log, ["detached", "socket 4205"]);
  assert.deepEqual(other.log, []);
});

test("about one person, it closes only their sockets: nobody else, and not the runner's", () => {
  const [ana, ben, runner] = [connection("ana"), connection("ben"), connection(null)];
  const documents = new Map([["room:ABC234:files", { connections: new Map([[ana, {}], [ben, {}], [runner, {}]]) }]]);
  closeRoomConnections({ documents } as unknown as Pick<Hocuspocus, "documents">, { roomId: "ABC234", userId: "ana" });
  assert.deepEqual(ana.log, ["detached", "socket 4205"]);
  assert.deepEqual(ben.log, []);
  assert.deepEqual(runner.log, []);
});

test("a room nobody has open is fine", () => {
  assert.deepEqual(closeRoomConnections({ documents: new Map() } as unknown as Pick<Hocuspocus, "documents">, { roomId: "ABC234" }), []);
});

test("a sign-in ending closes that device's connections in every room: not their other device's, nor the runner's", () => {
  const device = (sessionId: string | null) => ({ ...connection(sessionId ? "ana" : null), context: { userId: sessionId ? "ana" : null, sessionId } });
  const [here, there, other, runner] = [device("signed-out"), device("signed-out"), device("still-in"), device(null)];
  const documents = new Map([
    ["room:ABC234:files", { connections: new Map([[here, {}], [other, {}], [runner, {}]]) }],
    ["room:XYZ789:files", { connections: new Map([[there, {}]]) }],
  ]);
  const closed = closeSessionConnections({ documents } as unknown as Pick<Hocuspocus, "documents">, "signed-out");
  assert.equal(closed, 2);
  assert.deepEqual(here.log, ["detached", "socket 4206"]);
  assert.deepEqual(there.log, ["detached", "socket 4206"]);
  assert.deepEqual(other.log, []);
  assert.deepEqual(runner.log, []);
});

/** A server where Ana's document takes until `load()` to open, and Valkey says what the test tells it. */
async function opening(during: (say: (channel: string, message: string) => void) => void, before: (say: (channel: string, message: string) => void) => void = () => {}) {
  const valkey = Object.assign(new EventEmitter(), { subscribe: async () => 2, disconnect: () => {} });
  const say = (channel: string, message: string) => void valkey.emit("message", channel, message);
  let load = () => {};
  const loading = new Promise<void>((resolve) => (load = resolve));
  let asked = () => {};
  const isOpening = new Promise<void>((resolve) => (asked = resolve));
  const server = new Server({
    port: 0,
    quiet: true,
    stopOnSignals: false,
    extensions: [
      {
        async onAuthenticate() {
          return { userId: "ana", sessionId: "ana-laptop", roomId: "ABC234", askedAt: Date.now() };
        },
        async onLoadDocument() {
          asked();
          await loading;
        },
      },
      revocationExtension("", () => valkey as never),
    ],
  });
  await server.listen();
  before(say);
  await new Promise((resolve) => setTimeout(resolve, 5));
  let closed: number | null = null;
  const socket = new HocuspocusProviderWebsocket({ url: `ws://127.0.0.1:${server.address.port}`, maxAttempts: 1, onClose: ({ event }) => (closed ??= event.code) });
  const provider = new HocuspocusProvider({ websocketProvider: socket, name: "room:ABC234:files", token: "cookie" });
  provider.attach();
  try {
    await isOpening;
    during(say);
    load();
    await new Promise((resolve) => setTimeout(resolve, 300));
    return { closed, open: [...server.hocuspocus.documents.values()].reduce((all, document) => all + document.getConnectionsCount(), 0) };
  } finally {
    provider.destroy();
    socket.destroy();
    await server.destroy();
  }
}

test("someone whose rights went while their document was opening doesn't keep it", async () => {
  assert.deepEqual(await opening((say) => say(ROOM_ACCESS_CHANNEL, roomAccessMessage({ roomId: "ABC234", userId: "ana" }))), { closed: 4205, open: 0 });
  assert.deepEqual(await opening((say) => say(ROOM_ACCESS_CHANNEL, roomAccessMessage({ roomId: "ABC234" }))), { closed: 4205, open: 0 });
  assert.deepEqual(await opening((say) => say(SESSION_ENDED_CHANNEL, "ana-laptop")), { closed: 4206, open: 0 });
});

test("and someone it isn't about does, as does whoever asks after it", async () => {
  const other = (say: (channel: string, message: string) => void) => {
    say(ROOM_ACCESS_CHANNEL, roomAccessMessage({ roomId: "ABC234", userId: "ben" }));
    say(ROOM_ACCESS_CHANNEL, roomAccessMessage({ roomId: "XYZ789" }));
    say(SESSION_ENDED_CHANNEL, "ana-phone");
  };
  assert.deepEqual(await opening(other), { closed: null, open: 1 });
  assert.deepEqual(await opening(() => {}, (say) => say(ROOM_ACCESS_CHANNEL, roomAccessMessage({ roomId: "ABC234", userId: "ana" }))), { closed: null, open: 1 });
});
