/** The browsers and networks each person has signed in from, so that a new one can be told from the usual ones. */
import type { Redis } from "ioredis";

const REMEMBER_SECONDS = 180 * 24 * 3600;
const MOST = 60;

/** The part of an address that stays the same when a provider gives someone a new one: half of it, for either kind. */
export function network(ip: string | null): string | null {
  const plain = ip?.replace(/^::ffff:(?=\d+\.)/i, "");
  if (!plain) return null;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(plain)) return plain.split(".").slice(0, 2).join(".");
  if (!plain.includes(":")) return null;
  // "2001:db8::1" is 2001:db8:0:0:0:0:0:1.
  const [head = "", tail] = plain.toLowerCase().split("::");
  const start = head ? head.split(":") : [];
  const end = tail ? tail.split(":") : [];
  const whole = tail === undefined ? start : [...start, ...Array<string>(Math.max(0, 8 - start.length - end.length)).fill("0"), ...end];
  return whole.slice(0, 3).map((part) => part.replace(/^0+(?=.)/, "")).join(":");
}

export class SeenPlaces {
  constructor(private readonly redis: Pick<Redis, "scard" | "sadd" | "expire">) {}

  /** Whether the browser or the network is one they haven't used. The first ever isn't: there's nothing to compare it with. */
  async isNew(userId: string, browser: string, ip: string | null): Promise<boolean> {
    const key = `seen-places:${userId}`;
    const places = [`browser ${browser}`, ...(network(ip) ? [`network ${network(ip)}`] : [])];
    const before = await this.redis.scard(key);
    // Someone who has been everywhere isn't told about each place, and their list doesn't grow for ever.
    const added = before < MOST ? await this.redis.sadd(key, ...places) : 0;
    await this.redis.expire(key, REMEMBER_SECONDS);
    return before > 0 && added > 0;
  }
}
