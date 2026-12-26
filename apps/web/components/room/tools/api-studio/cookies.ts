/** Pure API Studio cookie parsing, matching and quotas; cookie values belong only to the caller's private device jar. */

import { PUBLIC_SUFFIX_RULES } from "./public-suffix-list";

export { COOKIE_PSL_VERSION } from "./public-suffix-list";

export type StudioCookie = {
  name: string;
  value: string;
  domain: string;
  path: string;
  hostOnly: boolean;
  secure: boolean;
  httpOnly: boolean;
  sameSite: "Strict" | "Lax" | "None" | null;
  /** The Expires attribute, before Max-Age takes precedence. */
  expires: number | null;
  maxAge: number | null;
  /** Effective expiry; null means the browser session. */
  expiresAt: number | null;
  createdAt: number;
  /** UTF-8 bytes in the original Set-Cookie field, including its attributes. */
  size: number;
};

export type CookieChange = { cookie: StudioCookie; deleted: boolean };
export type CookieHeader = { name: string; value: string };
export const COOKIE_LIMITS = { perDomain: 50, perJar: 3_000, bytes: 4_096 } as const;

const TOKEN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
const OCTETS = /^[\x21\x23-\x2B\x2D-\x3A\x3C-\x5B\x5D-\x7E]*$/;
const MAX_DATE = 8_640_000_000_000_000;
const encoder = new TextEncoder();
const bytes = (value: string) => encoder.encode(value).length;
const isIp = (host: string) => host.startsWith("[") || /^\d+(?:\.\d+){3}$/.test(host);
const secureOrigin = (url: URL) => url.protocol === "https:" || url.hostname.toLowerCase().replace(/\.$/, "") === "localhost";
const trimWsp = (value: string) => value.replace(/^[\t ]+|[\t ]+$/g, "");
const validValue = (value: string) => OCTETS.test(value.startsWith('"') && value.endsWith('"') && value.length >= 2 ? value.slice(1, -1) : value);

function requestUrl(raw: string): URL | null {
  try {
    const url = new URL(raw);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url;
  } catch { return null; }
}

/** URL supplies the same IDNA/IPv4 canonicalisation as the web runtime, without DNS or network access. */
function canonicalDomain(raw: string): string | null {
  if (!raw || /[\s/\\@?#%]/.test(raw) || (raw.includes(":") && !/^\[[0-9a-fA-F:]+\]$/.test(raw)) || raw.endsWith(".")) return null;
  try {
    const url = new URL(`http://${raw}/`);
    if (url.port || url.username || url.password || url.pathname !== "/") return null;
    const domain = url.hostname.toLowerCase();
    if (!domain || domain.length > 253 || domain.endsWith(".")) return null;
    if (!isIp(domain) && domain.split(".").some((label) => !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label))) return null;
    return domain;
  } catch { return null; }
}

const hostOf = (url: URL) => url.hostname.toLowerCase().replace(/\.$/, "");
const domainMatches = (host: string, domain: string) => host === domain || (!isIp(host) && !isIp(domain) && host.endsWith(`.${domain}`));

/** RFC 6265 section 5.1.4: the directory, excluding its final slash except at root. */
function defaultPath(pathname: string): string {
  if (!pathname.startsWith("/") || pathname.lastIndexOf("/") === 0) return "/";
  return pathname.slice(0, pathname.lastIndexOf("/"));
}

function pathMatches(requestPath: string, cookiePath: string): boolean {
  return requestPath === cookiePath || (requestPath.startsWith(cookiePath) && (cookiePath.endsWith("/") || requestPath[cookiePath.length] === "/"));
}

/** RFC 6265 section 5.1.1 token parsing also accepts obsolete cookie dates and two-digit years. */
function cookieDate(value: string): number | null {
  let day: number | undefined, month: number | undefined, year: number | undefined;
  let time: number[] | undefined;
  const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
  for (const token of value.split(/[\x09\x20-\x2F\x3B-\x40\x5B-\x60\x7B-\x7E]+/)) {
    const hms = /^(\d{1,2}):(\d{1,2}):(\d{1,2})(?:\D|$)/.exec(token);
    if (!time && hms) { time = hms.slice(1, 4).map(Number); continue; }
    const dayMatch = /^(\d{1,2})(?:\D|$)/.exec(token);
    if (day === undefined && dayMatch) { day = Number(dayMatch[1]); continue; }
    const monthIndex = months.indexOf(token.slice(0, 3).toLowerCase());
    if (month === undefined && monthIndex !== -1) { month = monthIndex; continue; }
    const yearMatch = /^(\d{2,4})(?:\D|$)/.exec(token);
    if (year === undefined && yearMatch) year = Number(yearMatch[1]);
  }
  if (year !== undefined && year >= 70 && year <= 99) year += 1900;
  else if (year !== undefined && year <= 69) year += 2000;
  if (day === undefined || month === undefined || year === undefined || !time || day < 1 || day > 31 || year < 1601 || time[0]! > 23 || time[1]! > 59 || time[2]! > 59) return null;
  const date = new Date(Date.UTC(year, month, day, time[0], time[1], time[2]));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month || date.getUTCDate() !== day) return null;
  return date.getTime();
}

/** A public suffix cannot own a Domain cookie. PSL wildcard exceptions take precedence over longest rules. */
function isPublicSuffix(domain: string): boolean {
  if (isIp(domain)) return false;
  const labels = domain.split(".");
  let suffixLabels = 1;
  for (let i = 0; i < labels.length; i++) {
    const suffix = labels.slice(i).join(".");
    if (PUBLIC_SUFFIX_RULES.has(`!${suffix}`)) return false;
    if (PUBLIC_SUFFIX_RULES.has(suffix)) suffixLabels = Math.max(suffixLabels, labels.length - i);
    if (i > 0 && PUBLIC_SUFFIX_RULES.has(`*.${suffix}`)) suffixLabels = Math.max(suffixLabels, labels.length - i + 1);
  }
  return labels.length === suffixLabels;
}

/** Warnings deliberately contain no header text or cookie value, including for malformed headers. */
export function parseSetCookie(raw: string, urlText: string, now = Date.now()): { cookie: StudioCookie | null; warning: string | null } {
  const skip = (reason: string) => ({ cookie: null, warning: `Skipped a Set-Cookie header: ${reason}` });
  const url = requestUrl(urlText);
  if (!url) return skip("the request URL is invalid.");
  if (typeof raw !== "string" || /[\x00-\x08\x0A-\x1F\x7F]/.test(raw)) return skip("it contains an invalid control character.");
  const size = bytes(raw);
  if (size > COOKIE_LIMITS.bytes) return skip("it is larger than 4 KB.");
  const parts = raw.split(";");
  const pair = parts.shift() ?? "";
  const equals = pair.indexOf("=");
  if (equals < 0) return skip("it has no name/value separator.");
  const name = trimWsp(pair.slice(0, equals)), value = trimWsp(pair.slice(equals + 1));
  if (!TOKEN.test(name) || !validValue(value)) return skip("its name or value is malformed.");
  const host = hostOf(url);
  let domain = host, hostOnly = true, path = defaultPath(url.pathname), domainAttribute: string | null = null;
  let secure = false, httpOnly = false, explicitRootPath = false;
  let sameSite: StudioCookie["sameSite"] = null;
  let expires: number | null = null, maxAge: number | null = null;
  const warnings: string[] = [];
  for (const part of parts) {
    const at = part.indexOf("=");
    const key = trimWsp(at < 0 ? part : part.slice(0, at)).toLowerCase();
    const attribute = trimWsp(at < 0 ? "" : part.slice(at + 1));
    if (key === "domain") {
      if (!attribute) { warnings.push("Ignored an empty Domain attribute."); continue; }
      domainAttribute = attribute;
    } else if (key === "path") {
      if (/[\x00-\x1F\x7F]/.test(attribute)) return skip("its Path contains an invalid control character.");
      path = attribute.startsWith("/") ? attribute : defaultPath(url.pathname);
      explicitRootPath = attribute === "/";
    } else if (key === "expires") {
      const parsed = cookieDate(attribute);
      if (parsed === null) warnings.push("Ignored an invalid Expires attribute.");
      else expires = parsed;
    } else if (key === "max-age") {
      if (!/^-?\d+$/.test(attribute)) warnings.push("Ignored an invalid Max-Age attribute.");
      else maxAge = Math.max(-Number.MAX_SAFE_INTEGER, Math.min(Number.MAX_SAFE_INTEGER, Number(attribute)));
    } else if (key === "secure") secure = true;
    else if (key === "httponly") httpOnly = true;
    else if (key === "samesite") {
      const lower = attribute.toLowerCase();
      sameSite = lower === "strict" ? "Strict" : lower === "lax" ? "Lax" : lower === "none" ? "None" : null;
    }
  }
  if (domainAttribute !== null) {
    const candidate = canonicalDomain(domainAttribute.replace(/^\./, ""));
    if (!candidate || !domainMatches(host, candidate)) return skip("its Domain does not match the request host.");
    if (isPublicSuffix(candidate)) {
      if (candidate !== host) return skip("its Domain is a public suffix.");
    } else { domain = candidate; hostOnly = false; }
  }
  if (secure && !secureOrigin(url)) return skip("Secure cookies require HTTPS or localhost.");
  if (sameSite === "None" && !secure) return skip("SameSite=None requires Secure.");
  if ((name.startsWith("__Secure-") || name.startsWith("__Host-") || name.startsWith("__Http-")) && (!secure || !secureOrigin(url))) return skip("its cookie prefix requires Secure.");
  if (name.startsWith("__Host-") && (domainAttribute !== null || !hostOnly || !explicitRootPath)) return skip("its cookie prefix requires Path=/ and no Domain attribute.");
  if ((name.startsWith("__Http-") || name.startsWith("__Host-Http-")) && !httpOnly) return skip("its cookie prefix requires HttpOnly.");
  const expiresAt = maxAge === null ? expires : maxAge <= 0 ? 0 : Math.min(MAX_DATE, now + maxAge * 1000);
  return { cookie: { name, value, domain, path, hostOnly, secure, httpOnly, sameSite, expires, maxAge, expiresAt, createdAt: now, size }, warning: warnings.length ? warnings.join(" ") : null };
}

/** Browser identity ignores hostOnly: replacement/deletion uses name, domain and path. */
export const cookieKey = (cookie: Pick<StudioCookie, "name" | "domain" | "path">): string => JSON.stringify([cookie.domain, cookie.path, cookie.name]);

function validStoredCookie(input: unknown): input is StudioCookie {
  if (!input || typeof input !== "object") return false;
  const c = input as StudioCookie;
  if (typeof c.name !== "string" || !TOKEN.test(c.name) || typeof c.value !== "string" || !validValue(c.value)) return false;
  if (typeof c.domain !== "string" || canonicalDomain(c.domain) !== c.domain || typeof c.path !== "string" || !c.path.startsWith("/") || /[\x00-\x1F\x7F;]/.test(c.path)) return false;
  if (typeof c.hostOnly !== "boolean" || typeof c.secure !== "boolean" || typeof c.httpOnly !== "boolean") return false;
  if (c.sameSite !== null && !["Strict", "Lax", "None"].includes(c.sameSite)) return false;
  if (!c.hostOnly && isPublicSuffix(c.domain)) return false;
  if (c.sameSite === "None" && !c.secure) return false;
  if (![c.expires, c.expiresAt].every((n) => n === null || (typeof n === "number" && Number.isInteger(n) && Math.abs(n) <= MAX_DATE))) return false;
  if (c.maxAge !== null && !Number.isSafeInteger(c.maxAge)) return false;
  if ((c.maxAge === null && c.expiresAt !== c.expires) || (c.maxAge !== null && c.expiresAt === null) || (c.maxAge !== null && c.maxAge <= 0 && c.expiresAt !== 0)) return false;
  if (/^__(?:Secure-|Host-|Http-)/.test(c.name) && !c.secure) return false;
  if (c.name.startsWith("__Host-") && (!c.hostOnly || c.path !== "/")) return false;
  if ((c.name.startsWith("__Http-") || c.name.startsWith("__Host-Http-")) && !c.httpOnly) return false;
  if (typeof c.createdAt !== "number" || !Number.isFinite(c.createdAt) || c.createdAt < 0 || c.createdAt > MAX_DATE || typeof c.size !== "number" || !Number.isSafeInteger(c.size) || c.size > COOKIE_LIMITS.bytes || c.size < bytes(`${c.name}=${c.value}`)) return false;
  return bytes(`${c.name}=${c.value}`) <= COOKIE_LIMITS.bytes;
}

/** Corrupt/foreign local data is discarded; expired entries are removed before oldest-first quotas. */
export function normalizeCookieJar(input: unknown, now = Date.now()): StudioCookie[] {
  if (!Array.isArray(input)) return [];
  const unique = new Map<string, StudioCookie>();
  for (const candidate of input) {
    try {
      if (!validStoredCookie(candidate) || (candidate.expiresAt !== null && candidate.expiresAt <= now)) continue;
      const c = candidate;
      unique.set(cookieKey(c), { name: c.name, value: c.value, domain: c.domain, path: c.path, hostOnly: c.hostOnly, secure: c.secure, httpOnly: c.httpOnly, sameSite: c.sameSite, expires: c.expires, maxAge: c.maxAge, expiresAt: c.expiresAt, createdAt: c.createdAt, size: c.size });
    } catch { /* A hostile object getter must not break a send. */ }
  }
  const newestFirst = [...unique.values()].map((cookie, index) => ({ cookie, index })).sort((a, b) => b.cookie.createdAt - a.cookie.createdAt || b.index - a.index);
  const counts = new Map<string, number>();
  const kept: typeof newestFirst = [];
  for (const entry of newestFirst) {
    const count = counts.get(entry.cookie.domain) ?? 0;
    if (count >= COOKIE_LIMITS.perDomain || kept.length >= COOKIE_LIMITS.perJar) continue;
    counts.set(entry.cookie.domain, count + 1);
    kept.push(entry);
  }
  return kept.sort((a, b) => a.cookie.createdAt - b.cookie.createdAt || a.index - b.index).map((entry) => entry.cookie);
}

/** Every separate Set-Cookie pair is handled at the URL that produced it, including a 3xx response. */
export function applySetCookies(jar: readonly StudioCookie[], headers: ReadonlyArray<readonly [string, string]>, url: string, now = Date.now()): { jar: StudioCookie[]; changes: CookieChange[]; warnings: string[] } {
  const next = new Map(normalizeCookieJar(jar, now).map((cookie) => [cookieKey(cookie), cookie]));
  const changes: CookieChange[] = [], warnings: string[] = [];
  let lastCreated = Math.max(-Infinity, ...[...next.values()].map((cookie) => cookie.createdAt));
  const source = requestUrl(url);
  for (const [name, value] of headers) {
    if (name.toLowerCase() !== "set-cookie") continue;
    const parsed = parseSetCookie(value, url, now);
    if (parsed.warning) warnings.push(parsed.warning);
    if (!parsed.cookie) continue;
    const cookie = parsed.cookie;
    if (source && !secureOrigin(source) && !cookie.secure && [...next.values()].some((old) => old.secure && old.name === cookie.name && (domainMatches(old.domain, cookie.domain) || domainMatches(cookie.domain, old.domain)) && pathMatches(cookie.path, old.path))) {
      warnings.push("Skipped a Set-Cookie header: an insecure response cannot overwrite a Secure cookie.");
      continue;
    }
    const key = cookieKey(cookie), previous = next.get(key);
    if (previous) cookie.createdAt = previous.createdAt;
    else { cookie.createdAt = Math.max(now, lastCreated + 0.01); lastCreated = cookie.createdAt; }
    const deleted = cookie.expiresAt !== null && cookie.expiresAt <= now;
    changes.push({ cookie, deleted });
    if (deleted) next.delete(key); else next.set(key, cookie);
  }
  const kept = normalizeCookieJar([...next.values()], now);
  if (kept.length < next.size) warnings.push("Cookie jar limits removed the oldest cookies.");
  return { jar: kept, changes, warnings };
}

function matchingCookies(jar: readonly StudioCookie[], urlText: string, now: number): StudioCookie[] {
  const url = requestUrl(urlText);
  if (!url) return [];
  const host = hostOf(url);
  return normalizeCookieJar(jar, now).filter((cookie) => (cookie.hostOnly ? host === cookie.domain : domainMatches(host, cookie.domain)) && pathMatches(url.pathname, cookie.path) && (!cookie.secure || secureOrigin(url))).sort((a, b) => b.path.length - a.path.length || a.createdAt - b.createdAt);
}

export function cookieHeader(jar: readonly StudioCookie[], url: string, now = Date.now()): string | null {
  const matching = matchingCookies(jar, url, now);
  return matching.length ? matching.map((cookie) => `${cookie.name}=${cookie.value}`).join("; ") : null;
}

function cookieSnapshot(header: string): Record<string, string> {
  const values = new Map<string, string>();
  for (const pair of header.split(";")) {
    const at = pair.indexOf("=");
    if (at < 0) continue;
    const name = trimWsp(pair.slice(0, at)), value = trimWsp(pair.slice(at + 1));
    if (TOKEN.test(name) && !values.has(name)) values.set(name, value);
  }
  return Object.fromEntries(values);
}

/** A hand-written Cookie header always wins; disabling the jar does not erase an explicit header. */
export function requestCookies(jar: readonly StudioCookie[], url: string, headers: readonly CookieHeader[], enabled = true, now = Date.now()): { headers: CookieHeader[]; cookies: Record<string, string>; warning: string | null } {
  const output = headers.map((header) => ({ ...header }));
  const manual = output.filter((header) => header.name.toLowerCase() === "cookie");
  if (manual.length) return { headers: output, cookies: cookieSnapshot(manual.map((header) => header.value).join("; ")), warning: "A Cookie header was entered by hand. It takes precedence over the cookie jar." };
  const value = enabled ? cookieHeader(jar, url, now) : null;
  if (value) output.push({ name: "Cookie", value });
  return { headers: output, cookies: value ? cookieSnapshot(value) : {}, warning: !enabled ? "The cookie jar is off for this request." : null };
}

/** Remove private cookie values before putting script text into logs, history or a shared document. */
export function redactCookieValues(text: string, values: readonly string[]): string {
  const variants = new Set<string>();
  for (const value of values) {
    if (!value) continue;
    for (const variant of [value, value.replace(/^"|"$/g, ""), JSON.stringify(value).slice(1, -1)]) if (variant) variants.add(variant);
    try { variants.add(encodeURIComponent(value)); } catch { /* A malformed manual UTF-16 value still gets exact redaction. */ }
  }
  if (!variants.size) return text;
  const pattern = [...variants].sort((a, b) => b.length - a.length).map((value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  return text.replace(new RegExp(pattern, "g"), "[cookie]");
}
