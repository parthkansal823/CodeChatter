import { useSyncExternalStore } from "react";

/** Narrower than Tailwind's `sm`: panels go over the editor, one at a time, instead of beside it. */
const QUERY = "(max-width: 639.98px)";

function subscribe(onChange: () => void) {
  const media = window.matchMedia(QUERY);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

export function usePhone(): boolean {
  return useSyncExternalStore(subscribe, () => window.matchMedia(QUERY).matches, () => false);
}
