/** Hands one resolved request to the API and gives back its answer. A form with files goes as bytes; an event stream comes back as it's received. */
import {
  formBoundary,
  HTTP_STREAM_TYPE,
  HTTP_STUDIO_LIMITS,
  multipartPieces,
  sendFrameHead,
  type HttpResponseData,
  type HttpSendInput,
  type HttpSendResult,
  type HttpStreamEnd,
  type HttpStreamHead,
  type HttpStreamLine,
  type SentPart,
} from "@codechatter/contracts";

// By its path and not "@/", which the unit tests don't know.
import { problemOf } from "../../../../lib/api";

/** Told of an event stream as it comes. Without one, an answer that never ends is read for as long as the API reads any. */
export type StreamWatcher = { onHead: (head: HttpStreamHead) => void; onText: (text: string) => void };
export class TooBigError extends Error {}

export async function sendRequest(roomId: string, input: HttpSendInput, parts: SentPart[] | null, watcher: StreamWatcher | null, signal?: AbortSignal): Promise<HttpSendResult> {
  const started = performance.now();
  const accept = watcher ? `application/json, ${HTTP_STREAM_TYPE}` : "application/json";
  const request = parts ? { path: "send-files", type: "application/octet-stream", body: formBody(input, parts) } : { path: "send", type: "application/json", body: JSON.stringify(input) };
  const response = await fetch(`/api/rooms/${roomId}/http/${request.path}`, { method: "POST", credentials: "same-origin", headers: { accept, "content-type": request.type }, body: request.body, signal });
  if (!response.ok) throw await problemOf(response);
  if (!watcher || !response.headers.get("content-type")?.startsWith(HTTP_STREAM_TYPE) || !response.body) return (await response.json()) as HttpSendResult;
  return readStream(response.body, watcher, () => Math.round(performance.now() - started), signal);
}

function formBody(input: HttpSendInput, parts: SentPart[]): Blob {
  const boundary = formBoundary();
  // A type typed by hand goes as it is: it's somebody testing what their server makes of it.
  const typed = input.headers.some((header) => header.name.toLowerCase() === "content-type");
  const headers = typed ? input.headers : [...input.headers, { name: "Content-Type", value: `multipart/form-data; boundary=${boundary}` }];
  const body = new Blob(multipartPieces(parts, boundary));
  if (body.size > HTTP_STUDIO_LIMITS.uploadBytes) {
    throw new TooBigError(`This form is ${(body.size / 1024 / 1024).toFixed(1)} MB. API Studio sends up to ${HTTP_STUDIO_LIMITS.uploadBytes / 1024 / 1024} MB at once, files included.`);
  }
  return new Blob([sendFrameHead({ ...input, headers, body: null }), body]);
}

/** Reads the lines of HttpStreamLine. Stopping it is a way for it to end, and what had come by then is the answer. */
async function readStream(body: ReadableStream<Uint8Array>, watcher: StreamWatcher, elapsed: () => number, signal?: AbortSignal): Promise<HttpSendResult> {
  let head: HttpStreamHead | null = null;
  let end: HttpStreamEnd | null = null;
  const text: string[] = [];
  const line = (raw: string) => {
    if (!raw) return;
    const said = JSON.parse(raw) as HttpStreamLine;
    if (said.type === "head") watcher.onHead((head = said.head));
    else if (said.type === "text") (text.push(said.text), watcher.onText(said.text));
    else end = said.end;
  };
  const reader = body.getReader();
  const decoder = new TextDecoder();
  try {
    let rest = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      const lines = (rest + decoder.decode(value, { stream: true })).split("\n");
      rest = lines.pop()!;
      lines.forEach(line);
    }
    line(rest);
  } catch (error) {
    if (!head) throw error;
  }
  if (!head) throw new Error("The answer had no head.");
  const got = text.join("");
  const { firstByteMs, ...rest } = head as HttpStreamHead;
  const ended = end ?? { reason: signal?.aborted ? ("you" as const) : ("broken" as const), totalMs: elapsed() };
  return { ok: true, ...rest, body: got, bodyEncoding: "text", size: new TextEncoder().encode(got).length, truncated: false, timing: { totalMs: ended.totalMs, firstByteMs }, ended } satisfies HttpResponseData;
}
