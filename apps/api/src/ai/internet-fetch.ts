/**
 * `fetch` for an address an organisation typed in (its own AI provider): only public internet addresses, over https. The host is looked up here,
 * every answer has to be public, and the connection goes to the one that was checked, so a second look-up can't swap in one of ours
 * (http-studio/ssrf-guard.ts). Redirects aren't followed, as they'd take the key with them. Answers stream.
 */
import { lookup } from "node:dns/promises";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import type { LookupFunction } from "node:net";
import { pipeline, Readable, Transform } from "node:stream";

import { BlockedTargetError, InvalidTargetError, UnresolvedHostError, vetTarget, type Resolver } from "../http-studio/ssrf-guard.js";

/** Why an address can't be used, for the person who typed it. */
export class AddressRefusedError extends Error {}

const resolveAll: Resolver = (host) => lookup(host, { all: true, verbatim: true });
const NO_BODY = new Set([204, 205, 304]);
/** Far more than the longest answer a model gives, and little enough to hold in memory. */
const MAX_ANSWER_BYTES = 16 * 1024 * 1024;
/** Silence for this long ends a call, as with Node's own fetch. */
const IDLE_MS = 5 * 60_000;
const NOT_HTTP = "The provider's answer wasn't one this server understands.";

/** The answer's body as it arrives, cut off if it never ends. */
function bodyOf(answer: Readable): ReadableStream {
  let bytes = 0;
  const counted = new Transform({
    transform(chunk: Buffer, _encoding, next) {
      bytes += chunk.length;
      if (bytes > MAX_ANSWER_BYTES) next(new Error("The provider's answer was too long."));
      else next(null, chunk);
    },
  });
  // Either end stopping stops the other; whoever reads the body hears why.
  pipeline(answer, counted, () => {});
  return Readable.toWeb(counted) as ReadableStream;
}

/** The hosts inside its own network this server lets organisations use (AI_ORG_PRIVATE_HOSTS): "host" for any port, or "host:port". */
export const privateHosts = (setting: string): string[] => setting.split(",").map((host) => host.trim().toLowerCase()).filter(Boolean);
const isAllowed = (url: URL, hosts: readonly string[]) => {
  const host = url.hostname.toLowerCase();
  // An address leaves out the usual port, and the setting may name it.
  return hosts.includes(host) || hosts.includes(`${host}:${url.port || (url.protocol === "https:" ? 443 : 80)}`);
};

/** The address to connect to, or null to look it up as usual (a host the server's owner named). */
export async function checkAddress(raw: string, hosts: readonly string[], resolve: Resolver = resolveAll): Promise<{ address: string; family: 4 | 6 } | null> {
  const url = new URL(raw);
  if (isAllowed(url, hosts)) return null;
  if (url.protocol !== "https:") throw new AddressRefusedError("The provider's address has to start with https://, or its key could be read on the way.");
  try {
    const { address, family } = await vetTarget(raw, resolve);
    return { address, family };
  } catch (error) {
    if (error instanceof UnresolvedHostError) throw new AddressRefusedError(error.message);
    if (error instanceof BlockedTargetError) throw new AddressRefusedError(`${url.hostname} isn't on the public internet, so this server doesn't call it. Whoever runs the server can allow it.`);
    if (error instanceof InvalidTargetError) throw new AddressRefusedError("That address can't be used.");
    throw error;
  }
}

export function internetFetch(hosts: readonly string[], resolve?: Resolver, idleMs = IDLE_MS): typeof fetch {
  return async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const pinned = await checkAddress(url.href, hosts, resolve);
    const body = request.body ? Buffer.from(await request.arrayBuffer()) : null;
    const headers = { ...Object.fromEntries(request.headers), "accept-encoding": "identity", ...(body && { "content-length": String(body.length) }) };
    const lookupPinned: LookupFunction | undefined = pinned
      ? (_host, options, callback) => (options.all ? callback(null, [pinned]) : callback(null, pinned.address, pinned.family))
      : undefined;
    return new Promise<Response>((settle, reject) => {
      const send = (url.protocol === "https:" ? httpsRequest : httpRequest)(url, { method: request.method, headers, signal: request.signal, ...(lookupPinned && { lookup: lookupPinned }) }, (answer) => {
        // Anyone's server can be at the other end. What it says may be nothing HTTP allows, and nobody would catch an error thrown here.
        try {
          const status = answer.statusCode ?? 0;
          const headers = new Headers();
          for (const [name, value] of Object.entries(answer.headers)) for (const one of [value ?? []].flat()) headers.append(name, one);
          if (status < 200 || status > 599) throw new Error(NOT_HTTP);
          settle(new Response(NO_BODY.has(status) ? null : bodyOf(answer), { status, headers }));
          // Nothing reads what might still come after one of these.
          if (NO_BODY.has(status)) answer.destroy();
        } catch {
          answer.destroy();
          reject(new Error(NOT_HTTP));
        }
      });
      send.setTimeout(idleMs, () => send.destroy(new Error("The provider stopped answering.")));
      send.on("upgrade", (_answer, socket) => {
        socket.destroy();
        reject(new Error(NOT_HTTP));
      });
      send.on("error", reject);
      send.end(body);
    });
  };
}
