/**
 * Bodies past the usual size, for the few routes that take them (main.ts). One is held in memory while it arrives and then worked through in one go,
 * with everybody else waiting: so whoever sends it says who they are first, and each has a few at a time. Who may do what is still decided by the route.
 */
import type { Auth } from "@codechatter/auth";
import { verifyServiceToken } from "@codechatter/auth/service-token";
import { HttpException, UnauthorizedException } from "@nestjs/common";
import { fromNodeHeaders } from "better-auth/node";
import type { NextFunction, Request, RequestHandler, Response } from "express";

/** What any request may hold, whoever sends it. */
export const USUAL_BODY = 1024 * 1024;
/** One that stops arriving is given up, as its sender has only so many at once. One that keeps trickling in has Node's five minutes. */
const NOTHING_FOR_MS = 30_000;

/** Whose request this is, by what it says about itself: null for a stranger, whose body is read like any other request's, up to the usual size. */
type Whose = (request: Request) => string | null | Promise<string | null>;

/** Somebody using the app, by their cookie. Anyone else is told so. */
export const signedIn = (auth: { api: Pick<Auth["api"], "getSession"> }): Whose => async (request) => {
  const session = await auth.api.getSession({ headers: fromNodeHeaders(request.headers) });
  if (!session) throw new UnauthorizedException("Sign in to continue.");
  return session.user.id;
};
/** One of our own services, by its token. */
export const ourService = (secret: string): Whose => (request) => verifyServiceToken(secret, request.headers.authorization?.replace(/^Bearer /, ""), "api")?.sub ?? null;

export function largeBodies(whose: Whose, read: RequestHandler, { atOnce = 3, nothingForMs = NOTHING_FOR_MS } = {}): RequestHandler {
  const busy = new Map<string, number>();
  return async (request: Request, response: Response, next: NextFunction): Promise<void> => {
    try {
      // Small enough for the reader every other route has, which comes next. One that doesn't say how long it is may be any length.
      const length = request.headers["content-length"];
      if (length !== undefined && Number(length) <= USUAL_BODY) return next();
      const sender = await whose(request);
      if (!sender) return next();
      const already = busy.get(sender) ?? 0;
      if (already >= atOnce) return next(new HttpException("You're sending a few large requests already. Try again when they're done.", 429));
      // They hung up while we looked: there'd be no close to hear, and their place would never be free again.
      if (response.destroyed || request.destroyed) return;
      busy.set(sender, already + 1);
      response.once("close", () => {
        const left = (busy.get(sender) ?? 1) - 1;
        if (left > 0) busy.set(sender, left);
        else busy.delete(sender);
      });
      request.setTimeout(nothingForMs, () => request.destroy());
      // Read: what's done with it may take as long as it takes.
      request.once("end", () => request.setTimeout(0));
      read(request, response, next);
    } catch (error) {
      next(error);
    }
  };
}
