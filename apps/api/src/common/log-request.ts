/**
 * What the log keeps about a request. Some addresses are a key by themselves (a candidate's link, a published page, a flow's webhook, resetting a password),
 * and what's after the ? can be a sign-in's code or what someone searched for. So long random parts and every value are left out, new routes' too.
 */
const HIDDEN = "[hidden]";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Long, and not words as our own routes are named. */
const isKey = (part: string) => part.length >= 20 && !UUID.test(part) && !/^[a-z-]+$/.test(part);

export function logUrl(url: string): string {
  const [path = "", ...rest] = url.split("?");
  const names = [...new URLSearchParams(rest.join("?")).keys()];
  const shown = path.split("/").map((part) => (isKey(part) ? HIDDEN : part)).join("/");
  return names.length ? `${shown}?${names.map((name) => `${encodeURIComponent(name)}=${HIDDEN}`).join("&")}` : shown;
}

type Logged = { url?: string; headers?: Record<string, unknown>; [name: string]: unknown };

/** Takes what pino-http says about a request. Its params and query have the same things again. */
export function logRequest({ params: _params, query: _query, headers = {}, url = "", ...rest }: Logged): Logged {
  // Where someone came from can be such an address too.
  const { referer: _referer, ...kept } = headers;
  return { ...rest, url: logUrl(url), headers: kept };
}
