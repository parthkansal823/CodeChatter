import { createHash } from "node:crypto";

/**
 * Where an authorization server sends the browser back to after someone signs in for an API Studio request (components/room/tools/api-studio/oauth-session.ts).
 * It hands what the address says to the tab that asked, which knows its own `state`, and closes. Nothing is sent anywhere from here, and the code goes from
 * the address at once.
 */
const SCRIPT = `
var said = new URLSearchParams(location.search);
var answer = { state: said.get("state") || "", code: said.get("code") || "", error: said.get("error") || "", description: said.get("error_description") || "" };
history.replaceState(null, "", location.pathname);
var words = document.querySelector("p");
if (!answer.state || !(answer.code || answer.error)) words.textContent = "This page is where a sign-in for API Studio ends. There's nothing to do here.";
else {
  var channel = new BroadcastChannel("cc-oauth");
  channel.postMessage(answer);
  words.textContent = answer.error ? "The sign-in didn't work. API Studio says why: you can close this window." : "You're signed in. You can close this window.";
  setTimeout(function () { channel.close(); window.close(); }, 300);
}`;

const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>API Studio sign-in</title>
<style>:root{color-scheme:light dark}body{font:14px system-ui,sans-serif;margin:0;min-height:100vh;display:grid;place-items:center;background:Canvas;color:CanvasText}p{padding:24px;text-align:center}</style>
</head><body><main><p role="status">One moment…</p></main><script>${SCRIPT}</script></body></html>`;

const CSP = [
  "default-src 'none'",
  `script-src 'sha256-${createHash("sha256").update(SCRIPT).digest("base64")}'`,
  "style-src 'unsafe-inline'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

export const dynamic = "force-static";

export function GET() {
  return new Response(PAGE, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "content-security-policy": CSP,
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
      "cache-control": "no-store",
    },
  });
}
