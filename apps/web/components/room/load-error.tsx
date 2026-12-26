/** What a room tool shows when it couldn't load: what went wrong, and a way to try again without reloading the page. */
import { RotateCw, TriangleAlert } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type Props = {
  /** Plain English, from the server when it says why. */
  message: string;
  onRetry: () => void;
  /** Trying again now: the button waits, and what went wrong stays readable. */
  retrying?: boolean;
  /** What couldn't be loaded ("Couldn't load automations"), for a whole tool. A small list leaves it out. */
  title?: string;
  className?: string;
};

export function LoadError({ message, onRetry, retrying = false, title, className }: Props) {
  const retry = (
    <Button size="xs" variant="outline" disabled={retrying} onClick={onRetry}>
      <RotateCw className={cn(retrying && "motion-safe:animate-spin")} /> {retrying ? "Trying…" : "Try again"}
    </Button>
  );
  if (!title) {
    return (
      <div role="alert" className={cn("grid justify-items-start gap-2 text-xs", className)}>
        <p className="max-w-prose break-words text-destructive">{message}</p>
        {retry}
      </div>
    );
  }
  return (
    <div role="alert" className={cn("grid justify-items-center gap-2 px-6 py-16 text-center", className)}>
      <TriangleAlert aria-hidden className="size-7 text-destructive" strokeWidth={1.5} />
      <h3 className="mt-1 text-sm font-medium">{title}</h3>
      <p className="mb-1 max-w-sm text-sm break-words text-muted-foreground">{message}</p>
      {retry}
    </div>
  );
}
