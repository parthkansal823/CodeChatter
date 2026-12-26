/**
 * The room's apps, from one button at the foot of the activity bar's views, so the bar keeps to the code's own views and the apps a person uses most. Each app
 * says in a line what it's for, grouped and coloured by group (tools/registry.ts), with a search; one is pinned to the bar from here. The panels beside the
 * code (AI, Notes, Activity…) are listed too, as they open on the right.
 */
"use client";

import { LayoutGrid, Pin, PinOff, Search } from "lucide-react";
import { useState } from "react";

import { ActivityButton } from "@/components/room/activity-button";
import { APP_GROUPS, groupOf, toneOf, type RoomTool } from "@/components/room/tools/registry";
import { IconTile } from "@/components/ui/icon-tile";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

type Props = {
  apps: RoomTool[];
  sides: RoomTool[];
  /** The app in the editor's place now, if any. */
  activeId: string | null;
  pinned: readonly string[];
  /** Pinning is for the Code layout; Research has its own set. */
  canPin: boolean;
  onOpen: (id: string) => void;
  onOpenSide: (id: string) => void;
  onTogglePin: (id: string) => void;
};

export function AppsLauncher({ apps, sides, activeId, pinned, canPin, onOpen, onOpenSide, onTogglePin }: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const words = query.trim().toLowerCase();
  const matches = (tool: RoomTool) => !words || `${tool.label} ${tool.description} ${tool.group ?? ""}`.toLowerCase().includes(words);
  const groups = [...APP_GROUPS.map((name) => ({ name, tools: apps.filter((tool) => groupOf(tool) === name && matches(tool)) })), { name: "Beside the code", tools: sides.filter(matches) }].filter((group) => group.tools.length > 0);
  const choose = (run: () => void) => {
    setOpen(false);
    setQuery("");
    run();
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <ActivityButton label="Apps" aria-expanded={open} className={cn(open && "bg-accent text-foreground")}>
          <LayoutGrid className="size-[18px]" />
        </ActivityButton>
      </PopoverTrigger>
      {/* An app or the editor taking focus as it loads shouldn't close it on someone who just opened it; clicking elsewhere still does. */}
      <PopoverContent
        side="right"
        align="start"
        sideOffset={8}
        collisionPadding={8}
        onFocusOutside={(event) => event.preventDefault()}
        className="flex max-h-(--radix-popover-content-available-height) w-[46rem] max-w-[calc(100vw-4.5rem)] flex-col gap-0 overflow-hidden p-0 text-xs"
      >
        <div className="flex items-center gap-2 border-b px-3.5 py-2">
          <Search className="size-3.5 shrink-0 text-muted-foreground" />
          <input
            autoFocus
            aria-label="Search apps"
            placeholder="What do you want to do?"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="h-7 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
        </div>
        <div role="group" aria-label="Apps" className="grid min-h-0 gap-3 overflow-y-auto p-2.5">
          {groups.length === 0 && <p className="px-2 py-6 text-center text-muted-foreground">Nothing here does that. Try another word, or open the AI and ask.</p>}
          {groups.map((group) => (
            <section key={group.name} aria-label={group.name} className="grid gap-0.5 sm:grid-cols-2">
              <h3 className="col-span-full px-2 pb-1 text-xs font-medium text-muted-foreground">{group.name}</h3>
              {group.tools.map((tool) => {
                const side = tool.placement === "side";
                const isPinned = pinned.includes(tool.id);
                const descriptionId = `app-about-${tool.id}`;
                return (
                  <div key={tool.id} className={cn("group/app flex items-start rounded-md hover:bg-accent", activeId === tool.id && "bg-selected hover:bg-selected")}>
                    <button
                      type="button"
                      aria-label={tool.label}
                      aria-describedby={descriptionId}
                      aria-pressed={side ? undefined : activeId === tool.id}
                      onClick={() => choose(() => (side ? onOpenSide(tool.id) : onOpen(tool.id)))}
                      className="flex min-w-0 flex-1 items-start gap-2.5 rounded-md px-2 py-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <IconTile icon={tool.icon} tone={toneOf(tool)} size="sm" className="mt-0.5" />
                      <span className="grid min-w-0">
                        <span className="text-sm font-medium text-foreground">{tool.label}</span>
                        <span id={descriptionId} className="line-clamp-2 text-muted-foreground">
                          {tool.description}
                        </span>
                      </span>
                    </button>
                    {canPin && !side && (
                      <button
                        type="button"
                        aria-label={isPinned ? `Unpin ${tool.label} from the bar` : `Pin ${tool.label} to the bar`}
                        aria-pressed={isPinned}
                        title={isPinned ? "Unpin from the bar" : "Pin to the bar"}
                        onClick={() => onTogglePin(tool.id)}
                        className={cn(
                          "mt-1.5 mr-1 flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-background hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                          isPinned ? "text-foreground" : "opacity-0 group-hover/app:opacity-100 pointer-coarse:opacity-100",
                        )}
                      >
                        {isPinned ? <PinOff className="size-3.5" /> : <Pin className="size-3.5" />}
                      </button>
                    )}
                  </div>
                );
              })}
            </section>
          ))}
        </div>
        {canPin && <p className="border-t bg-panel px-3.5 py-2 text-xs text-muted-foreground">Pin the ones you use most, and they stay in the bar.</p>}
      </PopoverContent>
    </Popover>
  );
}
