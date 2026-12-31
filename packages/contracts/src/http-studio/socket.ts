/**
 * WebSocket requests: what the browser and the API say to each other over /ws/request, and what a saved one becomes when it connects. The API makes
 * the connection, with the same rules as any other request, and passes the messages on.
 */
import { z } from "zod";

import type { OAuthToken } from "./oauth.js";
import { emptyBody, resolveRequest, substituteVariables, type RequestSpec, type VariableLookup } from "./request.js";
import { HttpHeaderInput, HTTP_STUDIO_LIMITS, LIVE_LIMITS, type HttpSendErrorCode, type HttpSendTarget } from "./send.js";

const SUBPROTOCOL = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;

/** The first message: where to connect. One connection for each socket to the API. */
export const SocketConnectInput = z.object({
  type: z.literal("connect"),
  url: z.string().trim().min(1, "Enter a URL.").max(HTTP_STUDIO_LIMITS.urlLength, "That URL is too long."),
  headers: z.array(HttpHeaderInput).max(HTTP_STUDIO_LIMITS.headerCount, `Send at most ${HTTP_STUDIO_LIMITS.headerCount} headers.`),
  protocols: z
    .array(z.string().max(256).regex(SUBPROTOCOL, "A subprotocol's name can't contain spaces or special characters."))
    .max(20, "Ask for at most 20 subprotocols.")
    .refine((names) => new Set(names).size === names.length, "The same subprotocol is there twice."),
});
export type SocketConnectInput = z.infer<typeof SocketConnectInput>;

export const SocketClientMessage = z.discriminatedUnion("type", [
  SocketConnectInput,
  z.object({ type: z.literal("send"), text: z.string().max(LIVE_LIMITS.messageBytes, "That message is over 1 MB.") }),
  z.object({ type: z.literal("close") }),
]);
export type SocketClientMessage = z.infer<typeof SocketClientMessage>;

/** Who ended it: the server at the other end, a limit of ours, the person's rights changing, or the person. */
export type SocketEndedBy = "server" | "size" | "time" | "access" | "you";
export type SocketServerMessage =
  | { type: "open"; target: HttpSendTarget; protocol: string; headers: Array<[string, string]>; ms: number }
  /** Text as it came, or base64 for a binary message. */
  | { type: "message"; data: string; binary: boolean; size: number }
  | { type: "closed"; by: SocketEndedBy; code: number; reason: string }
  /** It never opened. */
  | { type: "failed"; code: HttpSendErrorCode; message: string };

/** A WebSocket's address as the web address it's checked as, or null when it's another kind of address. */
export function socketHttpUrl(raw: string): string | null {
  const [, scheme, rest] = /^(wss?)(:\/\/.*)$/is.exec(raw.trim()) ?? [];
  return scheme ? `${scheme.length === 3 ? "https" : "http"}${rest}` : null;
}

export type SocketSpec = Pick<RequestSpec, "url" | "headers" | "auth"> & { subprotocols: string };
export type ResolvedSocket = { input: SocketConnectInput; missing: string[]; problems: string[] };

/** A saved WebSocket request with its variables filled in, as an ordinary one is (resolveRequest): the Auth tab's header or parameter goes with it too. */
export function resolveSocket(spec: SocketSpec, lookup: VariableLookup, oauth?: Pick<OAuthToken, "access" | "type"> | null): ResolvedSocket {
  const { input, missing, problems } = resolveRequest({ method: "GET", url: spec.url, headers: spec.headers, auth: spec.auth, body: emptyBody() }, lookup, oauth);
  const asked = substituteVariables(spec.subprotocols, lookup);
  const isProtocols = (name: string) => name.toLowerCase() === "sec-websocket-protocol";
  const protocols = [asked.text, ...input.headers.filter((header) => isProtocols(header.name)).map((header) => header.value)].flatMap((text) => text.split(/[\s,]+/)).filter(Boolean);
  return {
    // http:// is what a bare host gets; over a WebSocket that's ws://, and https:// is wss://.
    input: { type: "connect", url: input.url.replace(/^http/i, "ws"), headers: input.headers.filter((header) => !isProtocols(header.name)), protocols: [...new Set(protocols)] },
    missing: [...new Set([...missing, ...asked.missing])],
    problems,
  };
}

const CLOSE_CODES: Record<number, string> = {
  1000: "Closed normally.",
  1001: "The server is going away: it's stopping, or the page it was for has moved on.",
  1002: "One side broke the WebSocket protocol.",
  1003: "The server got a kind of data it doesn't take.",
  1005: "Closed without saying why.",
  1006: "The connection was lost: the server went away without closing it.",
  1007: "A message's text wasn't valid UTF-8, or not the format it should be.",
  1008: "A message broke the server's rules.",
  1009: "A message was too big.",
  1010: "The server didn't offer an extension that was needed.",
  1011: "The server hit an error.",
  1012: "The server is restarting.",
  1013: "The server is too busy. Try again later.",
  1014: "A gateway got a bad answer from the server behind it.",
  1015: "The secure connection failed.",
  3000: "You need to sign in to this server first.",
  3003: "The server doesn't let you do this.",
  3008: "The server waited too long.",
};

/** A close code in words. From 4000 on, only the server's own documentation knows. */
export function closeCodeText(code: number): string {
  return CLOSE_CODES[code] ?? (code >= 4000 && code < 5000 ? "One of the server's own codes: its documentation says what it means." : "An unusual close code.");
}
