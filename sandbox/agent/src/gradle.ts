/**
 * Gradle itself, for a room that may install packages. Gradle keeps its releases on GitHub, and a tunnel to github.com would also let a
 * room push code out to anyone's repository. So the proxy fetches a release for the room instead (GET /gradle/gradle-9.6.0-bin.zip, from
 * sandbox/image/gradle): only a file with a release's name, only by reading, and following links to nowhere but where Gradle keeps them.
 */
import { lookup } from "node:dns/promises";
import type { ServerResponse } from "node:http";
import { get } from "node:https";
import type { LookupFunction } from "node:net";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

import { isPublicAddress } from "./egress-policy.js";

const FILE = /^\/gradle\/(gradle-\d{1,2}(?:\.\d{1,3}){1,2}(?:-(?:rc|milestone)-\d{1,2})?-(?:bin|all)\.zip(?:\.sha256)?)$/;
const MOST_LINKS = 4;
/** A release with its sources and documentation is about 250 MB. */
const MOST_BYTES = 600 * 1024 * 1024;
const QUIET_MS = 30_000;

/** The file a request is for, or null when it isn't one of Gradle's releases. */
export const gradleFile = (path: string): string | null => FILE.exec(path)?.[1] ?? null;

/** Whether a link Gradle's server answered with is to somewhere it keeps its releases. */
export function mayFollow(link: string): boolean {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.port || url.username || url.password) return false;
  if (url.hostname === "github.com") return url.pathname.startsWith("/gradle/gradle-distributions/releases/download/");
  return ["services.gradle.org", "downloads.gradle.org"].includes(url.hostname) ? url.pathname.startsWith("/distributions/") : ["release-assets.githubusercontent.com", "objects.githubusercontent.com"].includes(url.hostname);
}

/** A name's addresses, refusing one that points inside, as for the tunnels (egress.ts). */
const publicLookup: LookupFunction = (host, options, done) => {
  lookup(host, { all: true, family: 4 }).then(
    (addresses) => {
      if (!addresses.length || !addresses.every((each) => isPublicAddress(each.address))) return done(new Error(`${host} has no public address`), "", 4);
      if (options.all) return done(null, addresses);
      done(null, addresses[0]!.address, 4);
    },
    (error: NodeJS.ErrnoException) => done(error, "", 4),
  );
};

/** Sends one of Gradle's release files to the room. Resolves with what to put in the log. */
export async function sendGradle(file: string, res: ServerResponse): Promise<{ ok: boolean; why?: string }> {
  let link = `https://services.gradle.org/distributions/${file}`;
  const say = (status: number, why: string) => {
    if (!res.headersSent) res.writeHead(status, { "content-type": "text/plain", connection: "close" }).end(`${why}\n`);
    else res.destroy();
    return { ok: false, why };
  };
  try {
    for (let links = 0; links <= MOST_LINKS; links += 1) {
      if (!mayFollow(link)) return say(502, "Gradle's server pointed somewhere this room may not reach");
      const answer = await new Promise<import("node:http").IncomingMessage>((resolve, reject) => {
        const request = get(link, { lookup: publicLookup, headers: { "user-agent": "gradle-download" } }, resolve);
        request.setTimeout(QUIET_MS, () => request.destroy(new Error("timed out")));
        request.on("error", reject);
      });
      const status = answer.statusCode ?? 0;
      if (status >= 300 && status < 400 && answer.headers.location) {
        answer.resume();
        link = new URL(answer.headers.location, link).href;
        continue;
      }
      if (status !== 200) {
        answer.resume();
        return say(status === 404 ? 404 : 502, status === 404 ? `Gradle has no release called ${file}` : `Gradle's server answered ${status}`);
      }
      const length = Number(answer.headers["content-length"]) || 0;
      if (length > MOST_BYTES) {
        answer.destroy();
        return say(502, "That file is too big to be a Gradle release");
      }
      let sent = 0;
      const counted = new Transform({
        transform(chunk: Buffer, _encoding, next) {
          sent += chunk.length;
          next(sent > MOST_BYTES ? new Error("too big") : null, chunk);
        },
      });
      res.writeHead(200, { "content-type": "application/octet-stream", ...(length && { "content-length": length }), connection: "close" });
      await pipeline(answer, counted, res);
      return { ok: true };
    }
    return say(502, "Gradle's server sent this in circles");
  } catch (error) {
    return say(502, `Couldn't get Gradle: ${error instanceof Error ? error.message : "the download failed"}`);
  }
}
