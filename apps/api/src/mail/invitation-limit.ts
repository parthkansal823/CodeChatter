import { Inject, Injectable } from "@nestjs/common";
import type { Redis } from "ioredis";

import { RateLimiter } from "../ai/rate-limit.js";
import { isGuest } from "../demo/guest-domain.js";
import { VALKEY } from "../infra/tokens.js";

/** Five of the largest batches of candidates. */
const MOST_A_DAY = 1000;
export const GUESTS_CANT_INVITE = "Guests can't send invitations by email. Share the link yourself, or make an account.";

/**
 * Invitations go to whatever address someone types. Without a limit, one account could have this server write to strangers all day, and a guest of the
 * demo, who gave no address of their own, could start at once.
 */
@Injectable()
export class InvitationLimit {
  private readonly limiter: RateLimiter;

  constructor(@Inject(VALKEY) redis: Redis) {
    this.limiter = new RateLimiter(redis, { limit: MOST_A_DAY, windowSeconds: 24 * 60 * 60, prefix: "mail:invitations" });
  }

  /** Counts one more invitation by this person. Why it can't be sent, or null when it can. */
  async refusal(person: { id: string; email: string }): Promise<{ status: 403 | 429; message: string } | null> {
    if (isGuest(person.email)) return { status: 403, message: GUESTS_CANT_INVITE };
    if ((await this.limiter.hit(person.id)).allowed) return null;
    return { status: 429, message: `That's ${MOST_A_DAY} invitations by email in a day, the most one person can send. Share the link yourself, or try again tomorrow.` };
  }
}
