/**
 * One WebSocket request of API Studio's: the browser says where to connect (SocketConnectInput), and messages then go both ways, until either end
 * closes it, a limit does, or the person may no longer run things. Who may open one, and what may be reached, are the callers' (socket.proxy.ts, http-studio.service.ts).
 */
import { SocketClientMessage, type HttpSendErrorCode, type SocketConnectInput, type SocketEndedBy, type SocketServerMessage } from "@codechatter/contracts";
import type { ClientRequestArgs } from "node:http";
import { performance } from "node:perf_hooks";
import WebSocket from "ws";

import { describe, notListening, SANDBOX_UNAVAILABLE, TransportError } from "./transport.js";

export type SocketLimits = { ms: number; messageBytes: number; socketBytes: number; socketMessages: number; openingMs: number };
export type SocketTarget = { url: URL; options: Pick<ClientRequestArgs, "headers" | "lookup">; notice?: string } & ({ target: "internet"; port?: undefined } | { target: "sandbox"; port: number });
export type SocketDeps = {
  limits: SocketLimits;
  /** A place for one more, as how to give it back. Throws a TransportError when they may not. */
  admit: () => Promise<() => void>;
  /** The checked address to connect to. Throws a TransportError that says why not. */
  prepare: (input: SocketConnectInput) => Promise<SocketTarget>;
};

/** Nothing asked for in this long: it's let go. */
const ASK_MS = 10_000;
const PING_MS = 30_000;
/** A server gets this long to say goodbye back. */
const CLOSE_MS = 5_000;
/** More than this waiting for a browser that isn't reading. */
const MOST_WAITING = 4 * 1024 * 1024;
const POLICY = 1008;

const bytesOf = (data: WebSocket.RawData): Buffer => (Array.isArray(data) ? Buffer.concat(data) : Buffer.isBuffer(data) ? data : Buffer.from(data));

function pairs(raw: string[]): Array<[string, string]> {
  return raw.flatMap((name, i) => (i % 2 ? [] : [[name, raw[i + 1] ?? ""] as [string, string]]));
}

/** Why the other end didn't open a WebSocket, from its ordinary answer. */
function refusal(status: number, statusText: string, location: string | undefined, port: number | undefined): { code: HttpSendErrorCode; message: string } {
  // The runner's own answer when the port has nobody listening.
  if (port !== undefined && status === 502) return { code: "sandbox_not_listening", message: notListening(port) };
  const said = `${status} ${statusText}`.trim().slice(0, 200);
  const why = status >= 300 && status < 400 && location ? `It points to ${location.slice(0, 500)}, and redirects aren't followed.` : status === 401 || status === 403 ? "It may want credentials: see Auth and Headers." : "Check the address: is that path a WebSocket?";
  return { code: "network", message: `The server answered ${said} instead of opening a WebSocket. ${why}` };
}

/** What `ws` says went wrong before a connection opened. */
function openingError(error: NodeJS.ErrnoException, { url, port }: SocketTarget, protocols: string[], openingMs: number): TransportError {
  if (/subprotocol/i.test(error.message)) {
    return new TransportError("network", protocols.length ? `The server didn't pick any of the subprotocols you asked for (${protocols.join(", ")}).` : "The server picked a subprotocol, and you asked for none. Add it under Headers.");
  }
  if (/handshake has timed out/i.test(error.message)) return new TransportError("timeout", `No answer within ${openingMs / 1000} seconds.`);
  if (/Sec-WebSocket|Upgrade header|Invalid header/i.test(error.message)) return new TransportError("network", "The server's answer wasn't a valid WebSocket handshake.");
  if (port === undefined) return describe(error, url, openingMs);
  // What's at the other end is the runner, which is nobody's business.
  return error.code === "ECONNREFUSED" ? new TransportError("sandbox_unavailable", SANDBOX_UNAVAILABLE) : new TransportError("network", `The server on port ${port} closed the connection instead of opening a WebSocket.`);
}

/** Starts passing messages. `end` closes both sides, saying why. */
export function relaySocket(client: WebSocket, deps: SocketDeps): { end: (by: SocketEndedBy, code?: number, reason?: string) => void } {
  const { limits } = deps;
  let upstream: WebSocket | null = null;
  let release = () => {};
  let asked = false;
  let open = false;
  let over = false;
  let answered = true;
  let messages = 0;
  let bytes = 0;

  const tell = (message: SocketServerMessage) => {
    if (client.readyState === WebSocket.OPEN) client.send(JSON.stringify(message));
  };
  const finish = (last: SocketServerMessage | null, code = 1000, reason = "") => {
    if (over) return;
    over = true;
    clearTimeout(timer);
    clearInterval(pinging);
    release();
    if (last) tell(last);
    client.close(code, reason);
    if (upstream?.readyState === WebSocket.CONNECTING) upstream.terminate();
    else upstream?.close(1000);
  };
  const end = (by: SocketEndedBy, code?: number, reason?: string) => finish({ type: "closed", by, code: 1000, reason: "" }, code, reason);
  const fail = (code: HttpSendErrorCode, message: string) => finish({ type: "failed", code, message });
  const failWith = (error: unknown) => (error instanceof TransportError ? fail(error.code, error.message) : fail("network", "The connection couldn't be made. Try again."));

  /** Counts a message either way. False: it was one too many, and it's over. */
  const count = (size: number): boolean => {
    messages += 1;
    bytes += size;
    if (messages <= limits.socketMessages && bytes <= limits.socketBytes && client.bufferedAmount <= MOST_WAITING) return true;
    end("size");
    return false;
  };

  let timer = setTimeout(() => finish(null, POLICY, "Say where to connect."), ASK_MS);
  // Someone whose laptop went to sleep never says they left.
  const pinging = setInterval(() => {
    if (!answered) return client.terminate();
    answered = false;
    client.ping();
  }, PING_MS);
  client.on("pong", () => (answered = true));

  async function connect(input: SocketConnectInput): Promise<void> {
    const started = performance.now();
    clearTimeout(timer);
    timer = setTimeout(() => fail("timeout", `No answer within ${limits.openingMs / 1000} seconds.`), limits.openingMs);
    const place = await deps.admit();
    if (over) return place();
    release = place;
    const way = await deps.prepare(input);
    const { url, options, target, port, notice } = way;
    if (over) return;
    // No compression: a small message that grows into a big one isn't worth guarding against.
    const how = { ...options, followRedirects: false, perMessageDeflate: false, maxPayload: limits.messageBytes, handshakeTimeout: limits.openingMs, closeTimeout: CLOSE_MS };
    const socket = new WebSocket(url, input.protocols, how);
    upstream = socket;
    let headers: Array<[string, string]> = [];
    let tooBig = false;
    socket.on("upgrade", (answer) => (headers = pairs(answer.rawHeaders)));
    socket.on("unexpected-response", (request, answer) => {
      const why = refusal(answer.statusCode ?? 0, answer.statusMessage ?? "", answer.headers.location, port);
      fail(why.code, why.message);
      request.destroy();
    });
    socket.on("open", () => {
      if (over) return;
      open = true;
      clearTimeout(timer);
      timer = setTimeout(() => end("time"), limits.ms);
      tell({ type: "open", target, protocol: socket.protocol, headers, ms: Math.round(performance.now() - started), ...(notice && { notice }) });
    });
    socket.on("message", (data, binary) => {
      if (over) return;
      const received = bytesOf(data);
      if (count(received.length)) tell({ type: "message", binary, size: received.length, data: received.toString(binary ? "base64" : "utf8") });
    });
    socket.on("error", (error: NodeJS.ErrnoException) => {
      if (!open) return failWith(openingError(error, way, input.protocols, limits.openingMs));
      tooBig = error.code === "WS_ERR_UNSUPPORTED_MESSAGE_LENGTH";
    });
    socket.on("close", (code, reason) => (tooBig ? end("size") : finish({ type: "closed", by: "server", code, reason: reason.toString() })));
  }

  client.on("message", (data, binary) => {
    if (over) return;
    let value: unknown;
    try {
      value = binary ? null : JSON.parse(data.toString());
    } catch {
      value = null;
    }
    const message = SocketClientMessage.safeParse(value);
    if (!message.success) return asked ? finish(null, POLICY, "That message can't be read.") : fail("invalid_request", message.error.issues.map((issue) => issue.message).join(" "));
    const { data: said } = message;
    if (said.type === "connect") {
      if (asked) return finish(null, POLICY, "One connection at a time.");
      asked = true;
      connect(said).catch(failWith);
    } else if (said.type === "close") end("you");
    else if (upstream?.readyState === WebSocket.OPEN) {
      const size = Buffer.byteLength(said.text);
      if (size > limits.messageBytes) return end("size");
      if (count(size)) upstream.send(said.text);
    }
  });
  client.on("close", () => finish(null));
  return { end };
}
