/** Runs before the app does, so an error while it starts is reported too (lib/telemetry.ts). */
import { flush, reportError } from "./lib/telemetry";

window.addEventListener("error", (event) => reportError(event.error ?? event.message));
window.addEventListener("unhandledrejection", (event) => reportError(event.reason));
// The last moment a browser promises to tell a page about.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") flush();
});
