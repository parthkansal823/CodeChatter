/** The API's way to collab, which keeps the rooms' live documents: a room's pages, drawings, tasks and the rest as files. */
import { signServiceToken } from "@codechatter/auth/service-token";
import { addressedSubject, mockSubject, publishedSubject, takeOutSubject, type MockAnswer, type MockCall, type MockLink, type PageLink, type PublishedPage, type TakenOutLine } from "@codechatter/contracts";
import { Inject, Injectable } from "@nestjs/common";

import type { Env } from "../config/env.js";
import { ENV } from "../infra/tokens.js";

/** Collab reads one document at a time, so nothing for this long means that it's gone. */
const SILENT_MS = 60_000;
/** Someone is waiting for the page to open. */
const PAGE_MS = 10_000;

/** Collab's address for web requests. In production it's only known if it was set. */
export const collabAddress = (env: Pick<Env, "COLLAB_INTERNAL_URL" | "NODE_ENV">): string | null =>
  env.COLLAB_INTERNAL_URL?.replace(/^ws/, "http") ?? (env.NODE_ENV === "production" ? null : "http://127.0.0.1:4100");

/** Whole lines of an answer, as they come. */
async function* linesOf(body: ReadableStream<Uint8Array>, cut: () => void): AsyncGenerator<string> {
  const reader = body.pipeThrough(new TextDecoderStream()).getReader();
  let parts: string[] = [];
  for (;;) {
    const silent = setTimeout(cut, SILENT_MS);
    const { done, value } = await reader.read().finally(() => clearTimeout(silent));
    if (done) break;
    const [end, ...lines] = value.split("\n");
    if (lines.length === 0) {
      parts.push(value);
      continue;
    }
    yield parts.join("") + end;
    yield* lines.slice(0, -1);
    parts = [lines.at(-1)!];
  }
  if (parts.join("")) yield parts.join("");
}

@Injectable()
export class CollabClient {
  constructor(@Inject(ENV) private readonly env: Env) {}

  /** A page published to the web. Null if its link opens nothing. `token` is null for one that's found by its own address. Throws if collab can't be reached. */
  async published({ roomId, pageId, token }: Omit<PageLink, "token"> & { token: string | null }): Promise<PublishedPage | null> {
    const service = signServiceToken(this.env.SERVICE_SECRET, { aud: "collab", sub: (token ? publishedSubject : addressedSubject)(roomId, pageId) });
    return this.read<PublishedPage>(`${roomId}/published/${pageId}/${token ?? "by-address"}`, service);
  }

  /** Something small of one room's, while someone waits for it. */
  private async read<T>(path: string, service: string): Promise<T | null> {
    const address = collabAddress(this.env);
    if (!address) throw new Error("COLLAB_INTERNAL_URL isn't set for the API.");
    const response = await fetch(`${address}/internal/rooms/${path}`, { headers: { authorization: `Bearer ${service}` }, signal: AbortSignal.timeout(PAGE_MS) });
    if (response.ok) return (await response.json()) as T;
    await response.body?.cancel();
    if (response.status === 404) return null;
    throw new Error(`Collab answered ${response.status}.`);
  }

  /** What a room's mock server says to a call. Null if the link opens nothing. Throws if collab can't be reached. */
  async mock({ roomId, token }: MockLink, call: MockCall): Promise<MockAnswer | null> {
    const service = signServiceToken(this.env.SERVICE_SECRET, { aud: "collab", sub: mockSubject(roomId) });
    const asked = Object.entries(call).filter((pair): pair is [string, string] => pair[1] !== undefined);
    return this.read<MockAnswer>(`${roomId}/mock/${token}?${new URLSearchParams(asked)}`, service);
  }

  /** Throws if it can't be reached, or stops before its end. Whether this person may have the room's things is for whoever asks to check. */
  async *takeOut(roomId: string, signal: AbortSignal): AsyncGenerator<Exclude<TakenOutLine, { done: true }>> {
    const address = collabAddress(this.env);
    if (!address) throw new Error("COLLAB_INTERNAL_URL isn't set for the API.");
    const token = signServiceToken(this.env.SERVICE_SECRET, { aud: "collab", sub: takeOutSubject(roomId) });
    const silent = new AbortController();
    const cut = () => silent.abort(new Error("Collab stopped answering."));
    const waiting = setTimeout(cut, SILENT_MS);
    const response = await fetch(`${address}/internal/rooms/${roomId}/take-out`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.any([signal, silent.signal]) }).finally(() => clearTimeout(waiting));
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw new Error(`Collab answered ${response.status}.`);
    }
    for await (const line of linesOf(response.body, cut)) {
      const piece = JSON.parse(line) as TakenOutLine;
      if ("done" in piece) return;
      yield piece;
    }
    throw new Error("Collab stopped part of the way.");
  }
}
