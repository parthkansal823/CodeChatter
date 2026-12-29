/** An app's icon at the top of its own page, in its group's colour, as in the bar on the left and the Apps list. */
import { TONE_TEXT } from "@/components/ui/icon-tile";
import { cn } from "@/lib/utils";

import { ROOM_TOOLS, toneOf } from "./registry";

export function ToolMark({ id, className }: { id: string; className?: string }) {
  const tool = ROOM_TOOLS.find((each) => each.id === id);
  return tool ? <tool.icon aria-hidden className={cn("size-4 shrink-0", TONE_TEXT[toneOf(tool)], className)} /> : null;
}
