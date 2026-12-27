/** An event stream (text/event-stream) passed on as it comes, as the lines of HttpStreamLine: until the server ends it, a limit does, or `signal`. */
import { HTTP_STREAM_TYPE, type HttpStreamEnd, type HttpStreamHead, type HttpStreamLine } from "@codechatter/contracts";
import type { ServerResponse } from "node:http";
import { performance } from "node:perf_hooks";
import type { Readable } from "node:stream";

export type RelayLimits = { ms: number; bytes: number };

/** An empty line this often: proxies close what says nothing, and a browser that has gone is noticed. */
const BEAT_MS = 15_000;
/** More than this waiting for a browser that isn't reading: it's let go. */
const MOST_WAITING = 8 * 1024 * 1024;
const LAST_WORDS_MS = 10_000;

/** Answers the browser with an event stream, a line at a time. */
export async function writeLines(res: ServerResponse, head: HttpStreamHead, lines: AsyncIterable<HttpStreamLine>): Promise<void> {
  const write = (line: HttpStreamLine | null) => {
    if (res.destroyed) return;
    res.write(line ? `${JSON.stringify(line)}\n` : "\n");
    if (res.writableLength > MOST_WAITING) res.destroy();
  };
  res.writeHead(200, { "content-type": HTTP_STREAM_TYPE, "cache-control": "no-store" });
  write({ type: "head", head });
  const beat = setInterval(() => write(null), BEAT_MS);
  try {
    for await (const line of lines) write(line);
  } finally {
    clearInterval(beat);
    res.end();
    setTimeout(() => res.writableFinished || res.destroy(), LAST_WORDS_MS).unref();
  }
}

/** `signal` aborts with "access" as its reason when the person's rights ended it; for anything else nobody's there to be told. */
export async function* eventLines(body: Readable, options: { limits: RelayLimits; signal: AbortSignal; started: number }): AsyncGenerator<Exclude<HttpStreamLine, { type: "head" }>> {
  const { limits, signal, started } = options;
  let reason: HttpStreamEnd["reason"] | null = null;
  const stop = (why: HttpStreamEnd["reason"]) => {
    reason ??= why;
    body.destroy();
  };
  const onAbort = () => stop(signal.reason === "access" ? "access" : "you");
  const timer = setTimeout(() => stop("time"), limits.ms);
  if (signal.aborted) onAbort();
  else signal.addEventListener("abort", onAbort, { once: true });

  // Event streams are always UTF-8, and a character can be cut in two between pieces.
  const decoder = new TextDecoder("utf-8");
  let left = limits.bytes;
  try {
    for await (const piece of body as AsyncIterable<Buffer>) {
      const text = decoder.decode(piece.subarray(0, left), { stream: true });
      left -= piece.length;
      if (text) yield { type: "text", text };
      if (left < 0) {
        reason ??= "size";
        break;
      }
    }
    reason ??= "server";
  } catch {
    reason ??= "broken";
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", onAbort);
    body.destroy();
  }
  yield { type: "end", end: { reason, totalMs: Math.round(performance.now() - started) } };
}
