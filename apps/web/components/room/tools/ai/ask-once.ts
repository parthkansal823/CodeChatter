/** One question to the room's AI outside the AI panel's conversation (a diagram, how a room starts): the answer as it streams, then whole. */
import type { AiChatInput, Steered } from "@codechatter/contracts";

import type { Hidden } from "./hidden-secrets";
import { createSseParser } from "./sse";
import { problemDetail } from "./use-ai-chat";

type Words = {
  onText?: (text: string) => void;
  /** What the AI wasn't shown, and text in what it was given that tells an AI what to do: known before its first word. */
  onHidden?: (hidden: Hidden) => void;
  onSteered?: (places: Steered[]) => void;
  refused: string;
  tooLong: string;
};

export async function askOnce(roomId: string, input: Pick<AiChatInput, "mode" | "messages" | "context">, signal: AbortSignal, { onText, onHidden, onSteered, refused, tooLong }: Words): Promise<string> {
  const response = await fetch(`/api/rooms/${roomId}/ai/chat`, {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json", accept: "text/event-stream" },
    body: JSON.stringify(input satisfies AiChatInput),
    signal,
  });
  if (!response.ok || !response.body) throw new Error(await problemDetail(response));
  let text = "";
  // Filled in by the stream's events.
  const end: { failure: string | null; done: boolean } = { failure: null, done: false };
  const parse = createSseParser((event) => {
    if (event.type === "delta") {
      text += event.text;
      onText?.(text);
    }
    else if (event.type === "done") {
      end.done = true;
      if (event.stop === "refusal") end.failure = refused;
      if (event.stop === "length") end.failure = tooLong;
    } else if (event.type === "hidden") onHidden?.({ count: event.count, names: event.names });
    else if (event.type === "steered") onSteered?.(event.places);
    else if (event.type === "error") end.failure = event.message;
  });
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    parse(value);
  }
  if (end.failure) throw new Error(end.failure);
  if (!end.done) throw new Error("The connection dropped before the answer finished. Try again.");
  return text;
}
