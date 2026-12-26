/** A button in the room's activity bar: an icon, its name beside it on hover or keyboard focus, and an orange edge while its panel or app is open. */
"use client";

import type { ComponentProps } from "react";

import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

type Props = Omit<ComponentProps<"button">, "aria-label"> & {
  label: string;
  /** Its panel or app is the one showing. Leave it out for a button that opens a menu. */
  active?: boolean;
};

export function ActivityButton({ label, active, className, children, ...props }: Props) {
  return (
    <Tooltip>
      <TooltipTrigger
        asChild
        // A list that closes gives the focus back here, which would open the name over what was just picked: only the keyboard's focus shows it.
        onFocus={(event) => {
          if (!event.currentTarget.matches(":focus-visible")) event.preventDefault();
        }}
      >
        <button
          type="button"
          aria-label={label}
          aria-pressed={active}
          {...props}
          className={cn(
            "relative flex size-9 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring max-sm:size-10",
            active && "bg-selected text-foreground hover:bg-selected",
            className,
          )}
        >
          {active && <span aria-hidden className="absolute inset-y-2 -left-1.5 w-thread rounded-full bg-brand" />}
          {children}
        </button>
      </TooltipTrigger>
      <TooltipContent side="right" sideOffset={4}>
        {label}
      </TooltipContent>
    </Tooltip>
  );
}
