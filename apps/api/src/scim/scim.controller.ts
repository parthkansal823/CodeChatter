/**
 * Where companies' directories send their changes, in the SCIM protocol (/api/scim/v2). The token says which organisation it's for, and nothing else in a
 * request can. packages/auth's scim.ts answers. Refusals are said in the protocol's own form, so the directory can show them to whoever runs it.
 */
import type { Scim } from "@codechatter/auth";
import { All, Controller, Inject, Logger, Req, Res } from "@nestjs/common";
import type { Request, Response } from "express";
import type { Redis } from "ioredis";

import { RateLimiter } from "../ai/rate-limit.js";
import { Public } from "../auth/public.decorator.js";
import { addressKey } from "../common/api-limits.js";
import { SCIM, VALKEY } from "../infra/tokens.js";
import { OrgScimService } from "./org-scim.service.js";

/** Everything the protocol has that we answer. Whatever else the sign-in library could do isn't reachable from here. */
const PATHS = /^\/(Users|Groups|Schemas|ResourceTypes)(\/[^/]+)?$|^\/ServiceProviderConfig$/;
const WRITES = ["POST", "PUT", "PATCH", "DELETE"];

@Controller("scim/v2")
export class ScimController {
  private readonly logger = new Logger(ScimController.name);
  /** A directory going through thousands of people, at a pace that leaves the server to others. */
  private readonly requests: RateLimiter;
  /** Tokens that aren't one, from an address. */
  private readonly strangers: RateLimiter;

  constructor(
    @Inject(VALKEY) redis: Redis,
    @Inject(SCIM) private readonly scim: Scim,
    private readonly orgs: OrgScimService,
  ) {
    this.requests = new RateLimiter(redis, { limit: 1200, windowSeconds: 60, prefix: "scim:org" });
    this.strangers = new RateLimiter(redis, { limit: 30, windowSeconds: 60, prefix: "scim:stranger" });
  }

  @Public()
  @All("*path")
  async all(@Req() request: Request, @Res() response: Response): Promise<void> {
    const refuse = (status: number, detail: string, headers: Record<string, string> = {}) => {
      response.status(status).set({ "Cache-Control": "no-store", ...headers }).type("application/scim+json");
      response.send(JSON.stringify({ schemas: ["urn:ietf:params:scim:api:messages:2.0:Error"], status: String(status), detail }));
    };
    const token = /^Bearer +(\S+)$/i.exec(request.get("authorization") ?? "")?.[1];
    const orgId = token ? await this.orgs.organisationOf(token) : null;
    if (!orgId) {
      const limit = await this.strangers.hit(addressKey(request.ip ?? "unknown"));
      if (!limit.allowed) return refuse(429, "Too many tries with a wrong token.", { "Retry-After": String(limit.retryAfterSeconds) });
      return refuse(401, "That token isn't right, or was replaced. Make a new one in CodeChatter's Settings, Single sign-on.", { "WWW-Authenticate": 'Bearer realm="CodeChatter"' });
    }
    const limit = await this.requests.hit(orgId);
    if (!limit.allowed) return refuse(429, "Too many requests. Go on after the time given.", { "Retry-After": String(limit.retryAfterSeconds) });

    const url = new URL(request.originalUrl, "http://scim");
    const path = url.pathname.slice("/api/scim/v2".length).replace(/\/$/, "");
    if (!PATHS.test(path)) return refuse(404, "There's nothing there.");
    if (request.method !== "GET" && !WRITES.includes(request.method)) return refuse(405, "That isn't something this can do.");
    try {
      const { response: answer, refused } = await this.scim.handle(orgId, { method: request.method, path, query: url.search, body: request.body as unknown });
      if (refused) await this.orgs.noteRefused(orgId, refused);
      const body = await answer.text();
      response.status(answer.status).set("Cache-Control", "no-store");
      for (const name of ["content-type", "location", "content-location", "retry-after"]) if (answer.headers.has(name)) response.setHeader(name, answer.headers.get(name)!);
      if (body) response.send(body);
      else response.end();
    } catch (error) {
      this.logger.error(`${request.method} ${path.split("/")[1]}: ${String(error)}`);
      refuse(500, "Something went wrong here. Try again.");
    }
  }
}
