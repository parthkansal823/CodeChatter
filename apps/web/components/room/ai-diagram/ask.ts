/** One question to the room's AI in Diagram mode, outside the AI panel's conversation: the answer as it streams, then whole. */
import type { AiChatInput } from "@codechatter/contracts";

import { problemDetail } from "@/components/room/tools/ai/use-ai-chat";
import { createSseParser } from "@/components/room/tools/ai/sse";

export async function askForDiagram(roomId: string, input: Pick<AiChatInput, "messages" | "context">, signal: AbortSignal, onText: (text: string) => void): Promise<string> {
  const response = await fetch(`/api/rooms/${roomId}/ai/chat`, {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json", accept: "text/event-stream" },
    body: JSON.stringify({ mode: "diagram", ...input } satisfies AiChatInput),
    signal,
  });
  if (!response.ok || !response.body) throw new Error(await problemDetail(response));
  let text = "";
  // Filled in by the stream's events.
  const end: { failure: string | null; done: boolean } = { failure: null, done: false };
  const parse = createSseParser((event) => {
    if (event.type === "delta") onText((text += event.text));
    else if (event.type === "done") {
      end.done = true;
      if (event.stop === "refusal") end.failure = "The model declined to draw this.";
      if (event.stop === "length") end.failure = "The diagram was too long for the model to finish. Ask for something smaller.";
    } else end.failure = event.message;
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
