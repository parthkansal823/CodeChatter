/** Passes one WebSocket's messages on to another, no faster than they're taken: what waits for someone who isn't reading is in this process's memory, which is everyone's. */
import WebSocket from "ws";

const HOLD_AT = 1024 * 1024;

export function passOn(from: WebSocket, to: WebSocket): void {
  from.on("message", (data, binary) => {
    // One that's being closed (its rights are gone) can still send for a while.
    if (from.readyState !== WebSocket.OPEN || to.readyState !== WebSocket.OPEN) return;
    to.send(data, { binary }, () => {
      if (from.isPaused && to.bufferedAmount < HOLD_AT / 2) from.resume();
    });
    if (to.bufferedAmount > HOLD_AT) from.pause();
  });
  // Held back, it wouldn't hear that the other end has gone.
  to.once("close", () => from.resume());
}

/** A browser and the runner, both ways. Nothing is read from the browser until the runner is there to take it. */
export function passBothWays(browser: WebSocket, runner: WebSocket): void {
  browser.pause();
  runner.once("open", () => browser.resume());
  passOn(browser, runner);
  passOn(runner, browser);
}
