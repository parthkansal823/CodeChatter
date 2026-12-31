/**
 * What one person may cost everybody else. This server is one process with every room in it, and a document can be tens of megabytes: asking for it again
 * takes twenty bytes, and what's sent to someone who isn't reading waits here. So there's an end to what waits for a person, to how much of the time they
 * may take, and to what's read from someone who hasn't said who they are. Whoever goes past it is disconnected, and may come back.
 */
import type { afterHandleMessagePayload, beforeHandleMessagePayload, connectedPayload, Connection, Extension, onAuthenticatePayload, onUpgradePayload } from "@hocuspocus/server";

import type { CollabContext } from "./access.js";

const MB = 1024 * 1024;
const LIMITS = {
  /** Sent to one person and not taken yet, or sent by them and not worked through yet. A room's files can be 25 MB, and they may have a few tabs on a slow line. */
  waiting: 128 * MB,
  /** Of the server's time, in each window: a third. */
  spentMs: 10_000,
  windowMs: 30_000,
  /** Before they've said who they are, which takes a few hundred bytes. */
  stranger: MB,
};
/** The largest message: all of an import's files in one. */
export const LARGEST_MESSAGE = 64 * MB;
const LOOK_EVERY_MS = 500;
/** A message that took this long lets others go first before the next. */
const LONG_MS = 20;

type Person = { id: string; connections: Set<Connection>; since: number; spent: number; last: number };
type Socket = { bufferedAmount?: number; terminate?: () => void; close: () => void };
type Raw = { bytesRead: number; destroyed: boolean; destroy: () => void };

/** What this server has worked, in milliseconds: neither waiting for the database nor a busy machine is anyone's doing. */
const worked = () => {
  const { user, system } = process.threadCpuUsage();
  return (user + system) / 1000;
};
const socketOf = (connection: Connection) => connection.webSocket as unknown as Socket;

export function limitsExtension(given: Partial<typeof LIMITS> = {}): Extension {
  const limits = { ...LIMITS, ...given };
  const people = new Map<string, Person>();
  const strangers = new Map<string, Set<Raw>>();
  const started = new WeakMap<Connection, number>();
  let timer: NodeJS.Timeout | null = null;

  /** Null for our own services, which take what they're sent and send what a room holds. */
  function personOf(context: CollabContext, connection: Connection): Person | null {
    if (!context.userId) return null;
    let person = people.get(context.userId);
    if (!person) people.set(context.userId, (person = { id: context.userId, connections: new Set(), since: Date.now(), spent: 0, last: 0 }));
    if (!person.connections.has(connection)) {
      person.connections.add(connection);
      const them = person;
      connection.onClose(() => them.connections.delete(connection));
    }
    return person;
  }

  /** A socket can carry several documents. */
  const socketsOf = (person: Person) => new Set([...person.connections].map(socketOf));
  const unread = (person: Person) => [...socketsOf(person)].reduce((all, socket) => all + (socket.bufferedAmount ?? 0), 0);
  const unworked = (person: Person) =>
    [...person.connections].reduce((all, connection) => all + (connection as unknown as { messageQueue: Uint8Array[] }).messageQueue.reduce((size, message) => size + message.byteLength, 0), 0);

  function end(person: Person, why: string): void {
    console.warn(`[collab] disconnected ${person.id}: ${why}`);
    // Not a goodbye: it would wait behind what they aren't reading.
    for (const socket of socketsOf(person)) (socket.terminate ?? socket.close).call(socket);
  }

  function look(): void {
    const now = Date.now();
    for (const [id, person] of people) {
      if (person.connections.size === 0 && now - person.since > limits.windowMs) people.delete(id);
      else if (unread(person) + unworked(person) > limits.waiting) end(person, "too much was waiting for them");
    }
    for (const [key, sockets] of strangers) {
      for (const socket of sockets) {
        if (!socket.destroyed && socket.bytesRead > limits.stranger) socket.destroy();
        if (socket.destroyed) sockets.delete(socket);
      }
      if (sockets.size === 0) strangers.delete(key);
    }
  }

  return {
    extensionName: "limits",
    async onConfigure() {
      timer = setInterval(look, LOOK_EVERY_MS);
      timer.unref();
    },
    async onUpgrade({ request, socket }: onUpgradePayload) {
      const key = String(request.headers["sec-websocket-key"]);
      strangers.set(key, (strangers.get(key) ?? new Set()).add(socket as Raw));
    },
    /** After access.ts, so whoever gets here is let in. */
    async onAuthenticate({ requestHeaders }: onAuthenticatePayload) {
      strangers.delete(requestHeaders.get("sec-websocket-key") ?? "");
    },
    async connected({ connection, context }: connectedPayload<CollabContext>) {
      personOf(context, connection);
    },
    async beforeHandleMessage({ connection, context }: beforeHandleMessagePayload<CollabContext>) {
      const person = personOf(context, connection);
      if (!person) return;
      // One person's messages are worked through without a pause otherwise, however many have come.
      if (person.last > LONG_MS) await new Promise((resolve) => setImmediate(resolve));
      if (Date.now() - person.since > limits.windowMs) Object.assign(person, { since: Date.now(), spent: 0 });
      const why = person.spent > limits.spentMs ? "they took too much of the server's time" : unread(person) > limits.waiting ? "too much was waiting for them" : null;
      if (why) {
        end(person, why);
        throw Object.assign(new Error(why), { code: 4429, reason: why });
      }
      started.set(connection, worked());
    },
    async afterHandleMessage({ connection, context }: afterHandleMessagePayload<CollabContext>) {
      const person = personOf(context, connection);
      if (!person) return;
      const now = worked();
      person.last = now - (started.get(connection) ?? now);
      person.spent += person.last;
    },
    async onDestroy() {
      if (timer) clearInterval(timer);
    },
  };
}
