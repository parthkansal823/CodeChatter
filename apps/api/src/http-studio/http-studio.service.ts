import {
  HTTP_STUDIO_LIMITS,
  LIVE_LIMITS,
  sandboxTarget,
  socketHttpUrl,
  type HttpHeaderInput,
  type HttpSendErrorCode,
  type HttpSendInput,
  type HttpSendResult,
  type HttpSendTarget,
  type HttpStreamHead,
  type SocketConnectInput,
} from "@codechatter/contracts";
import { Inject, Injectable, Logger } from "@nestjs/common";
import type { Redis } from "ioredis";
import { lookup } from "node:dns/promises";
import { performance } from "node:perf_hooks";
import type { Readable } from "node:stream";

import type { Env } from "../config/env.js";
import { ENV, VALKEY } from "../infra/tokens.js";
import { RunnerClient, type RunnerUser } from "../runner/runner.client.js";
import { LiveSlots } from "./live-slots.js";
import { encodeBody } from "./response-body.js";
import type { SocketTarget } from "./socket-relay.js";
import {
  BlockedTargetError,
  InvalidTargetError,
  outgoingHeaders,
  sandboxRunnerPath,
  UnresolvedHostError,
  vetTarget,
  type Resolver,
} from "./ssrf-guard.js";
import { notListening, pinnedLookup, SANDBOX_UNAVAILABLE, transport, TransportError, type TransportResponse } from "./transport.js";

const DNS_TIMEOUT_MS = 10_000;

/** Every address for a name, from the system resolver (hosts file included). */
const resolveAll: Resolver = (host) =>
  Promise.race([
    lookup(host, { all: true, verbatim: true }),
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error("DNS timeout")), DNS_TIMEOUT_MS).unref()),
  ]);

/** Where a request goes, once it may: the runner for a port of the sandbox, or the address on the internet that was checked. */
type Way = { url: URL; headers: Record<string, string | string[]>; address?: { address: string; family: 4 | 6 }; port?: number; notice?: string };

/** An event stream that has started: read it, and give its place back. */
export type LiveAnswer = { live: Readable; head: HttpStreamHead; started: number; release: () => void };

/** Why it wasn't sent, as the browser hears it; null for a mistake of ours. */
function asTransportError(error: unknown): TransportError | null {
  if (error instanceof TransportError) return error;
  if (error instanceof BlockedTargetError) return new TransportError("blocked", error.message);
  if (error instanceof InvalidTargetError) return new TransportError("invalid_request", error.message);
  if (error instanceof UnresolvedHostError) return new TransportError("dns", error.message);
  return null;
}

/**
 * Sends API Studio requests: to the public internet through the SSRF guard,
 * or to a dev server in the room's sandbox through the runner's preview
 * route (the same tunnel live previews use). WebSockets go the same ways.
 */
@Injectable()
export class HttpStudioService {
  private readonly logger = new Logger("HttpStudio");

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(VALKEY) private readonly redis: Redis,
    private readonly runner: RunnerClient,
    private readonly slots: LiveSlots,
  ) {}

  /** A one-minute window per person, shared by every API instance. */
  async allow(userId: string): Promise<{ allowed: boolean; retryAfterSeconds: number; message: string }> {
    const now = Date.now();
    const key = `http-studio:sends:${userId}:${Math.floor(now / 60_000)}`;
    const count = await this.redis.incr(key);
    if (count === 1) await this.redis.expire(key, 90);
    const retryAfterSeconds = Math.max(1, 60 - Math.floor((now % 60_000) / 1000));
    return {
      allowed: count <= HTTP_STUDIO_LIMITS.sendsPerMinute,
      retryAfterSeconds,
      message: `You've sent ${HTTP_STUDIO_LIMITS.sendsPerMinute} requests in the last minute. Wait ${retryAfterSeconds} seconds and send again.`,
    };
  }

  /** A place for something that stays open, as how to give it back. */
  async holdOpen(userId: string): Promise<() => void> {
    const release = await this.slots.take("open", userId);
    if (!release) throw new TransportError("too_many_open", `You have ${LIVE_LIMITS.openPerPerson} event streams and WebSockets open already. Stop one and try again.`);
    return release;
  }

  /** A place for a form with files, held in memory while it's sent. Null: they have as many as they may. */
  holdUpload(userId: string): Promise<(() => void) | null> {
    return this.slots.take("upload", userId);
  }

  /** `live`: the browser can take an event stream as it comes, so one is handed over as it starts instead of waited for. */
  async send(roomId: string, user: RunnerUser, input: HttpSendInput, body: Buffer | null, options: { signal: AbortSignal; live: boolean }): Promise<HttpSendResult | LiveAnswer> {
    const started = performance.now();
    const elapsed = () => Math.round(performance.now() - started);
    const target: HttpSendTarget = sandboxTarget(input.url) ? "sandbox" : "internet";
    const failure = (code: HttpSendErrorCode, message: string): HttpSendResult => {
      this.logger.debug(`${user.id} ${roomId} ${input.method} ${target} failed: ${code}`);
      return { ok: false, target, code, message, timing: { totalMs: elapsed() } };
    };

    try {
      const way = await this.route(roomId, user, input.url, input.headers);
      const response = await this.exchange(way, {
        method: input.method,
        body,
        timeoutMs: way.port === undefined ? Math.max(1000, HTTP_STUDIO_LIMITS.timeoutMs - elapsed()) : HTTP_STUDIO_LIMITS.timeoutMs,
        signal: options.signal,
        ...(options.live && { live: (type) => /^\s*text\/event-stream\s*(;|$)/i.test(type) }),
      });
      const { status, statusText, headers, firstByteMs, live } = response;
      const notice = way.notice ? { notice: way.notice } : {};

      if (live) {
        try {
          const release = await this.holdOpen(user.id);
          this.logger.debug(`${user.id} ${roomId} ${input.method} ${target} ${status} event stream`);
          return { live, head: { target, status, statusText, headers, firstByteMs, ...notice }, started, release };
        } catch (error) {
          live.destroy();
          throw error;
        }
      }

      const contentType = headers.find(([name]) => name.toLowerCase() === "content-type")?.[1];
      this.logger.debug(`${user.id} ${roomId} ${input.method} ${target} ${status} ${response.body.length}B ${elapsed()}ms`);
      return {
        ok: true,
        target,
        status,
        statusText,
        headers,
        ...encodeBody(response.body, contentType),
        size: response.body.length,
        truncated: response.truncated,
        timing: { totalMs: elapsed(), firstByteMs },
        ...notice,
      };
    } catch (error) {
      const known = asTransportError(error);
      if (known) return failure(known.code, known.message);
      throw error;
    }
  }

  /** Where a WebSocket connects, through the same guard as every other request. */
  async socketTarget(roomId: string, user: RunnerUser, input: SocketConnectInput): Promise<SocketTarget> {
    const asHttp = socketHttpUrl(input.url);
    if (!asHttp) throw new TransportError("invalid_request", "A WebSocket's address starts with ws:// or wss://.");
    try {
      // The handshake's own headers are the client's to write; subprotocols have their own place.
      const way = await this.route(roomId, user, asHttp, input.headers.filter(({ name }) => !/^sec-websocket-/i.test(name)));
      const url = new URL(way.url);
      url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
      url.hash = "";
      this.logger.debug(`${user.id} ${roomId} websocket ${way.port === undefined ? "internet" : "sandbox"}`);
      return {
        url,
        options: { headers: way.headers, ...(way.address && { lookup: pinnedLookup(way.address.address, way.address.family) }) },
        ...(way.port === undefined ? { target: "internet" } : { target: "sandbox", port: way.port }),
        ...(way.notice && { notice: way.notice }),
      };
    } catch (error) {
      throw asTransportError(error) ?? error;
    }
  }

  private async route(roomId: string, user: RunnerUser, rawUrl: string, given: HttpHeaderInput[]): Promise<Way> {
    const headers = outgoingHeaders(given, HTTP_STUDIO_LIMITS.headerBytes);
    const sandbox = sandboxTarget(rawUrl);
    if (!sandbox) {
      const { url, address, family } = await vetTarget(rawUrl, resolveAll);
      return { url, headers, address: { address, family } };
    }
    if (sandbox.secure) throw new InvalidTargetError("The sandbox is reached without TLS. Use http://localhost:<port>, or ws:// for a WebSocket.");
    let notice: string | undefined;
    // The runner's preview route takes Authorization for its own token and
    // drops it before the dev server, so the person's can't ride along.
    for (const name of Object.keys(headers)) {
      if (name.toLowerCase() === "authorization") {
        delete headers[name];
        notice = "The Authorization header isn't passed to servers in the sandbox yet, so this request went without it. Use an API key header to test auth for now.";
      }
    }
    headers.authorization = this.runner.headers(roomId, user).authorization!;
    return { url: new URL(sandboxRunnerPath(roomId, sandbox.port, sandbox.path), this.env.RUNNER_URL), headers, port: sandbox.port, ...(notice && { notice }) };
  }

  private async exchange(way: Way, how: { method: string; body: Buffer | null; timeoutMs: number; signal: AbortSignal; live?: (type: string) => boolean }): Promise<TransportResponse> {
    const { url, headers, address, port } = way;
    const request = { url, headers, ...how, maxBytes: HTTP_STUDIO_LIMITS.responseBytes };
    if (port === undefined) return transport({ ...request, address });
    let response: TransportResponse;
    try {
      response = await transport(request);
    } catch (error) {
      if (error instanceof TransportError && error.code === "timeout") {
        throw new TransportError("timeout", `Port ${port} in the sandbox didn't answer within ${HTTP_STUDIO_LIMITS.timeoutMs / 1000} seconds.`);
      }
      throw new TransportError("sandbox_unavailable", SANDBOX_UNAVAILABLE);
    }
    // The runner answers for a port nobody listens on with its own waiting page.
    const refresh = response.headers.some(([name]) => name.toLowerCase() === "refresh");
    if (response.status === 502 && refresh && response.body.includes("Nothing is answering on port")) {
      throw new TransportError("sandbox_not_listening", notListening(port));
    }
    return response;
  }
}
