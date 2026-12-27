import type { Auth, AuthSession, OriginPolicy } from "@codechatter/auth";
import { ForbiddenException, Inject, Injectable, UnauthorizedException, type CanActivate, type ExecutionContext } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { fromNodeHeaders } from "better-auth/node";
import type { Request, Response } from "express";
import type { Redis } from "ioredis";

import { PersonLimit } from "../common/api-limits.js";
import type { Env } from "../config/env.js";
import { AUTH, ENV, ORIGINS, VALKEY } from "../infra/tokens.js";
import { IS_PUBLIC } from "./public.decorator.js";

export type AuthedRequest = Request & { session: AuthSession };

const READS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Global guard: every route needs a valid Better Auth session cookie unless
 * marked @Public(). Deny by default, so a new controller never ships open by
 * accident. It also counts each person's requests (common/api-limits.ts).
 *
 * The cookie comes along with a request another site's page makes from the same
 * domain (a preview, whatever else is hosted there), so a request that changes
 * something also has to come from one of our own pages. Browsers always say
 * which page it was; what isn't a browser says nothing, and has no cookie of
 * someone else's to misuse.
 */
@Injectable()
export class SessionGuard implements CanActivate {
  private readonly limit: PersonLimit;

  constructor(
    @Inject(AUTH) private readonly auth: Auth,
    private readonly reflector: Reflector,
    @Inject(VALKEY) redis: Redis,
    @Inject(ENV) env: Env,
    @Inject(ORIGINS) private readonly origins: OriginPolicy,
  ) {
    this.limit = new PersonLimit(redis, env.API_RATE_LIMIT);
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    // APP_GUARD also runs on WebSocket gateway messages. Sockets are
    // authenticated once, in the gateway's connection middleware
    // (realtime/events.gateway.ts), so this guard handles HTTP only.
    if (context.getType() !== "http") return true;

    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [context.getHandler(), context.getClass()]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest<AuthedRequest>();
    const { origin } = request.headers;
    if (origin && !READS.has(request.method) && !this.origins.isAllowed(origin)) throw new ForbiddenException("That request came from another website.");
    const session = await this.auth.api.getSession({ headers: fromNodeHeaders(request.headers) });
    if (!session) throw new UnauthorizedException("Sign in to continue.");
    request.session = session;
    await this.limit.check(session.user.id, context.switchToHttp().getResponse<Response>());
    return true;
  }
}
