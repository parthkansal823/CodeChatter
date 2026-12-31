/**
 * How many requests the API takes: per person, so one signed-in script can't slow everyone else down, and per address, for
 * callers who aren't signed in or change accounts. Sign-in, the AI, webhooks and others have tighter limits of their own.
 */
import { HttpException, Logger } from "@nestjs/common";
import type { NextFunction, Request, Response } from "express";
import type { Redis } from "ioredis";

import { RateLimiter } from "../ai/rate-limit.js";

const WINDOW_SECONDS = 60;
const logger = new Logger("ApiLimits");

/** An address inside the server's own network: the web server, the runner, a health check. Behind it is a person's own limit, not this one. */
export function isInternalAddress(ip: string | undefined): boolean {
  if (!ip) return true;
  const plain = ip.toLowerCase().replace(/^::ffff:/, "");
  return /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(plain) || plain === "::1" || /^f[cd][0-9a-f]{2}:/.test(plain);
}

/** One IPv6 customer has a whole /64, so it's counted as one address. */
export function addressKey(ip: string): string {
  const plain = ip.toLowerCase().replace(/^::ffff:(?=\d+\.)/, "");
  if (!plain.includes(":")) return plain;
  const [head = "", tail] = plain.split("::");
  const start = head ? head.split(":") : [];
  const end = tail ? tail.split(":") : [];
  const groups = tail === undefined ? start : [...start, ...Array<string>(Math.max(0, 8 - start.length - end.length)).fill("0"), ...end];
  return groups.slice(0, 4).map((group) => group.replace(/^0+(?=.)/, "")).join(":");
}

export const tooManyRequests = (seconds: number) => `Too many requests. Try again in ${seconds === 1 ? "a second" : `${seconds} seconds`}.`;

/** Whether they may go on. When Valkey is away they may: a limit is no reason to stop everything. */
async function wait(limiter: RateLimiter, key: string): Promise<number> {
  try {
    const { allowed, retryAfterSeconds } = await limiter.hit(key);
    return allowed ? 0 : retryAfterSeconds;
  } catch (error) {
    logger.warn(`limits aren't being counted: ${String(error)}`);
    return 0;
  }
}

/** Per signed-in person. 0 turns it off. */
export class PersonLimit {
  private readonly limiter: RateLimiter | null;
  constructor(redis: Pick<Redis, "multi" | "decr">, perMinute: number) {
    this.limiter = perMinute > 0 ? new RateLimiter(redis, { limit: perMinute, windowSeconds: WINDOW_SECONDS, prefix: "api:person" }) : null;
  }

  /** Counts one more, and gives the seconds they have to wait: 0 for whoever may go on. */
  async count(userId: string): Promise<number> {
    return this.limiter ? wait(this.limiter, userId) : 0;
  }

  async check(userId: string, response: Pick<Response, "setHeader">): Promise<void> {
    const seconds = await this.count(userId);
    if (!seconds) return;
    response.setHeader("Retry-After", String(seconds));
    throw new HttpException(tooManyRequests(seconds), 429);
  }
}

/** Per address, before anything else looks at the request. High, as a whole office can share one. 0 turns it off. */
export function addressLimit(redis: Pick<Redis, "multi" | "decr">, perMinute: number) {
  const limiter = perMinute > 0 ? new RateLimiter(redis, { limit: perMinute, windowSeconds: WINDOW_SECONDS, prefix: "api:address" }) : null;
  return async (request: Request, response: Response, next: NextFunction): Promise<void> => {
    if (!limiter || isInternalAddress(request.ip)) return next();
    const seconds = await wait(limiter, addressKey(request.ip!));
    if (!seconds) return next();
    response.setHeader("Retry-After", String(seconds));
    response.status(429).type("application/problem+json").json({ type: "about:blank", title: "too many requests", status: 429, detail: tooManyRequests(seconds), instance: request.originalUrl });
  };
}
