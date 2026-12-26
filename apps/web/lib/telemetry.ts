/**
 * Tells the server how fast its pages feel in people's browsers, and what broke in them (POST /api/telemetry, which only counts and logs).
 * It says which page by its pattern, never by its address, and only on signed-in pages. Nothing goes to anyone else.
 */
import { webPage } from "@codechatter/contracts/web-pages";

type Vital = { name: string; value: number };
type Report = { message: string; stack?: string; digest?: string };

const MOST_ERRORS = 10; // on one page load: a mistake in a loop says enough in its first few
const WAIT_MS = 5_000;

const waiting = new Map<string, { vitals: Vital[]; errors: Report[] }>();
const seen = new Set<string>();
let timer: ReturnType<typeof setTimeout> | undefined;

function queueFor(page: string) {
  const queue = waiting.get(page) ?? { vitals: [], errors: [] };
  waiting.set(page, queue);
  timer ??= setTimeout(flush, WAIT_MS);
  return queue;
}

/** Sent with a beacon, so the last of it goes even as the page closes. */
export function flush(): void {
  clearTimeout(timer);
  timer = undefined;
  for (const [page, { vitals, errors }] of waiting) {
    for (let i = 0; i === 0 || i * 20 < vitals.length || i * 5 < errors.length; i += 1) {
      const body = JSON.stringify({ page, vitals: vitals.slice(i * 20, (i + 1) * 20), errors: errors.slice(i * 5, (i + 1) * 5) });
      navigator.sendBeacon("/api/telemetry", new Blob([body], { type: "application/json" }));
    }
  }
  waiting.clear();
}

export function reportVital(vital: Vital, pathname = location.pathname): void {
  const page = webPage(pathname);
  if (page === "other" || !Number.isFinite(vital.value) || vital.value < 0) return;
  queueFor(page).vitals.push({ name: vital.name, value: vital.value });
}

/** An error worth telling the server about, or null: not one the browser, an extension or a cancelled request makes on its own. */
export function asReport(error: unknown): Report | null {
  const thrown = error instanceof Error ? error : null;
  const message = (thrown ? `${thrown.name}: ${thrown.message}` : typeof error === "string" ? error : "").trim();
  if (!message || /^(AbortError|Canceled)\b|: Canceled$|ResizeObserver loop|^Script error\.?$|NEXT_(REDIRECT|HTTP_ERROR)/.test(message)) return null;
  if (thrown?.stack && /(chrome|moz|safari-web)-extension:/.test(thrown.stack)) return null;
  const digest = thrown && "digest" in thrown && typeof thrown.digest === "string" ? thrown.digest : undefined;
  return { message: message.slice(0, 300), ...(thrown?.stack && { stack: thrown.stack.slice(0, 2_000) }), ...(digest && { digest: digest.slice(0, 100) }) };
}

export function reportError(error: unknown, pathname = location.pathname): void {
  const page = webPage(pathname);
  const report = page === "other" ? null : asReport(error);
  if (!report || seen.has(report.message) || seen.size >= MOST_ERRORS) return;
  seen.add(report.message);
  queueFor(page).errors.push(report);
}
