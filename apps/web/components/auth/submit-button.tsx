"use client";

import { useSyncExternalStore, type ComponentProps } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const never = () => () => {};

/**
 * The button that sends a form on a page people arrive at. It waits for the page's script: sent sooner, by a click or by Enter, the browser would load the page
 * again and what was typed would be gone. It looks the same meanwhile, as that's over in a moment on most connections.
 */
export function SubmitButton({ disabled, className, ...props }: ComponentProps<typeof Button>) {
  const ready = useSyncExternalStore(never, () => true, () => false);
  return <Button type="submit" disabled={!ready || disabled} className={cn(className, !ready && "disabled:opacity-100")} {...props} />;
}
