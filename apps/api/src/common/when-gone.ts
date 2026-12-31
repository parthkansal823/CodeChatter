import type { Response } from "express";

/**
 * Stops the work once nobody is waiting for its answer: they pressed Stop, typed on or left. They can be gone before this is asked, while their rights were
 * being checked, and then there's no event still to come.
 */
export function whenGone(res: Pick<Response, "destroyed" | "writableFinished" | "once">): AbortController {
  const gone = new AbortController();
  const stop = () => {
    if (!res.writableFinished) gone.abort();
  };
  if (res.destroyed) stop();
  else res.once("close", stop);
  return gone;
}
