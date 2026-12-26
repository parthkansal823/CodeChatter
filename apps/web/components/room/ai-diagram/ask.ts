/** One question to the room's AI in Diagram mode. */
import type { AiChatInput } from "@codechatter/contracts";

import { askOnce } from "@/components/room/tools/ai/ask-once";

export const askForDiagram = (roomId: string, input: Pick<AiChatInput, "messages" | "context">, signal: AbortSignal, onText: (text: string) => void): Promise<string> =>
  askOnce(roomId, { mode: "diagram", ...input }, signal, { onText, refused: "The model declined to draw this.", tooLong: "The diagram was too long for the model to finish. Ask for something smaller." });
