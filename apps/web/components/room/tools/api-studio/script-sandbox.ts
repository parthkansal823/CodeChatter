/**
 * Runs one of API Studio's scripts (scripts.ts) where it can't reach anything: a hidden frame of /frames/script, with an opaque origin and no network,
 * runs it in a worker it stops after five seconds. Only the frame's own answers are listened to. What a script sends with pm.sendRequest, `send` sends.
 */
import type { ScriptAnswer } from "./script-send";
import { readResult, type ScriptInput, type ScriptResult } from "./scripts";
import { workerSource } from "./script-worker-source";

const SECONDS = 5;
/** Browsers keep the frame's page for an hour: another version is another address. */
const FRAME = "/frames/script?v=2";

export type ScriptRunOptions = { send: (request: unknown, signal: AbortSignal) => Promise<ScriptAnswer>; signal?: AbortSignal };

export function runScript(code: string, input: ScriptInput, { send, signal }: ScriptRunOptions): Promise<ScriptResult> {
  const { source, userLine } = workerSource(code);
  const id = crypto.randomUUID();
  return new Promise((resolve) => {
    const frame = document.createElement("iframe");
    frame.title = "Script";
    frame.hidden = true;
    frame.setAttribute("aria-hidden", "true");
    frame.setAttribute("sandbox", "allow-scripts");
    frame.src = FRAME;
    let settled = false;
    // What it sent that's still on its way when it ends is given up.
    const over = new AbortController();
    const settle = (result: ScriptResult) => {
      if (settled) return;
      settled = true;
      window.removeEventListener("message", onMessage);
      signal?.removeEventListener("abort", cancel);
      clearTimeout(timer);
      over.abort();
      frame.remove();
      resolve(result);
    };
    const stopped = (error: string) => settle({ tests: [], logs: [], variables: {}, error });
    const cancel = () => stopped("It was cancelled.");
    // The frame stops the worker itself; this is for a frame that never answers at all.
    const timer = setTimeout(() => stopped("The script couldn't start. Reload the page and try again."), (SECONDS + 10) * 1000);
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frame.contentWindow) return;
      const data = event.data as { __ccScriptReady?: boolean; __ccScriptResult?: boolean; __ccScriptSend?: boolean; id?: string; result?: unknown; send?: unknown; request?: unknown } | null;
      if (data?.__ccScriptReady) frame.contentWindow?.postMessage({ __ccScript: true, id, source, input, timeoutMs: SECONDS * 1000 }, "*");
      else if (data?.id !== id) return;
      else if (data.__ccScriptResult) settle(readResult(data.result, userLine));
      else if (data.__ccScriptSend) {
        // It started, and from here the frame's own clock is the one that counts.
        clearTimeout(timer);
        void send(data.request, over.signal).then((answer) => {
          if (!settled) frame.contentWindow?.postMessage({ __ccScriptAnswer: true, id, send: data.send, answer }, "*");
        });
      }
    };
    if (signal?.aborted) return cancel();
    signal?.addEventListener("abort", cancel);
    window.addEventListener("message", onMessage);
    document.body.appendChild(frame);
  });
}
