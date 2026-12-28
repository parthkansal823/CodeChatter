import { Catch, HttpException, HttpStatus, Logger, type ArgumentsHost, type ExceptionFilter } from "@nestjs/common";
import type { Request, Response } from "express";

/** What's wrong with a body that couldn't be read, from Express's parsers: too long, cut off, or in an encoding they don't know. It's the caller's mistake, not ours. */
export function unreadableBody(error: unknown): { status: number; detail: string } | null {
  // `expose` is how they mark what's safe to tell the caller.
  if (!(error instanceof Error) || !("statusCode" in error) || !("expose" in error) || error.expose !== true) return null;
  const { statusCode } = error;
  if (typeof statusCode !== "number" || statusCode < 400 || statusCode > 499) return null;
  if (statusCode === 413) return { status: 413, detail: "That's too much for one request. Send less at a time." };
  if (statusCode === 415) return { status: 415, detail: "The API can't read a request in that encoding. Send it as UTF-8." };
  return { status: statusCode, detail: "The API couldn't read that request." };
}

/** PostgreSQL keeps no NUL in text (22021) or in JSON (22P05), so it refuses to store or look for one. Whoever sent it should hear that, whichever field it was in. */
export function textWithNul(error: unknown): { status: number; detail: string } | null {
  for (let each = error, deep = 0; each instanceof Error && deep < 5; each = each.cause, deep += 1) {
    if ("code" in each && (each.code === "22021" || each.code === "22P05")) return { status: 400, detail: "Some of that text has a character that can't be saved (NUL). Take it out and try again." };
  }
  return null;
}

/**
 * Every error leaves the API as RFC 9457 `application/problem+json`, so the
 * web client handles one shape. Unexpected errors are logged in full and
 * returned without internals (v1 leaked paths and hosts via /health/full).
 */
@Catch()
export class ProblemFilter implements ExceptionFilter {
  private readonly logger = new Logger("Problem");

  catch(error: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    let status: number = HttpStatus.INTERNAL_SERVER_ERROR;
    let detail = "Something went wrong on our side.";
    let errors: unknown;
    let secrets: unknown;
    let code: unknown;

    const theirs = unreadableBody(error) ?? textWithNul(error);
    if (theirs) ({ status, detail } = theirs);
    else if (error instanceof HttpException) {
      status = error.getStatus();
      const body = error.getResponse();
      if (typeof body === "string") detail = body;
      else if (body && typeof body === "object") {
        const b = body as { message?: unknown; errors?: unknown; secrets?: unknown; code?: unknown };
        detail = Array.isArray(b.message) ? b.message.join("; ") : String(b.message ?? error.message);
        errors = b.errors;
        // The secret scan's findings (github/secret-scan.ts), for the browser to show.
        secrets = b.secrets;
        // Which rule refused (contracts/org-policy.ts), for a page to offer the way past it.
        code = b.code;
      }
    } else {
      this.logger.error(error instanceof Error ? error.stack : String(error));
    }

    response
      .status(status)
      .type("application/problem+json")
      .json({
        type: "about:blank",
        title: (HttpStatus[status] ?? "error").replaceAll("_", " ").toLowerCase(),
        status,
        detail,
        instance: request.originalUrl,
        ...(errors !== undefined && { errors }),
        ...(secrets !== undefined && { secrets }),
        ...(typeof code === "string" && { code }),
      });
  }
}
