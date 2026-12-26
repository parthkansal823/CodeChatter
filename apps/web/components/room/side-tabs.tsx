/** The side panel's tabs: Chat, People and the tools beside the code. They scroll sideways and fade at the edge when there are more than fit, and "All panels" lists every one. */
"use client";

import { ChevronDown, X, type LucideIcon } from "lucide-react";
import { useEffect, useRef } from "react";

import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

export type SideTab = { id: string; label: string; icon: LucideIcon; /** People waiting to join, on People. */ badge?: number };

export function SideTabs({ tabs, current, onSelect, onHide }: { tabs: SideTab[]; current: string; onSelect: (id: string) => void; onHide: () => void }) {
  // Keep the chosen one in view.
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [current]);

  return (
    <div className="flex h-9 shrink-0 items-stretch border-b bg-chrome max-sm:h-11">
      <div
        ref={list}
        role="tablist"
        aria-label="Side panel"
        // The fade falls on the padding once the last tab is in view, so nothing is ever faded that can't be scrolled to.
        className="flex min-w-0 flex-1 items-stretch gap-4 overflow-x-auto pr-6 pl-3 [mask-image:linear-gradient(to_right,black_calc(100%-1.5rem),transparent)] [scrollbar-width:none]"
      >
        {tabs.map((tab) => {
          const selected = current === tab.id;
          return (
            <button
              key={tab.id}
              role="tab"
              type="button"
              aria-selected={selected}
              aria-label={tab.badge ? `${tab.label}, ${tab.badge} waiting to join` : undefined}
              onClick={() => onSelect(tab.id)}
              className={cn(
                "relative shrink-0 text-xs font-medium whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                selected ? "text-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {tab.label}
              {Boolean(tab.badge) && <span className="ml-1 rounded-full bg-brand px-1 text-[9px] leading-none font-semibold text-brand-foreground tabular-nums">{tab.badge}</span>}
              {selected && <span aria-hidden className="absolute inset-x-0 bottom-0 h-[2px] bg-brand" />}
            </button>
          );
        })}
      </div>
      <div className="flex shrink-0 items-center gap-0.5 pr-1.5">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-xs" aria-label="All panels" title="All panels" className="max-sm:size-10">
              <ChevronDown />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            {tabs.map((tab) => (
              <DropdownMenuItem key={tab.id} onSelect={() => onSelect(tab.id)} className={cn(current === tab.id && "bg-selected")}>
                <tab.icon /> {tab.label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <Button variant="ghost" size="icon-xs" aria-label="Hide the side panel" title="Hide the side panel" onClick={onHide} className="max-sm:size-10">
          <X />
        </Button>
      </div>
    </div>
  );
}
