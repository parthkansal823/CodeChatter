/** The web app's signed-in pages, as patterns. On its own, without zod, because every page of the web app loads it (`@codechatter/contracts/web-pages`). */

/** Every page a signed-in person opens (a test in apps/web keeps this the same as its app folder). As a metric's label, so it's a fixed list. */
export const WEB_PAGES = [
  "/admin",
  "/dashboard",
  "/explore",
  "/interviews",
  "/interviews/[id]",
  "/interviews/batches/[id]",
  "/interviews/new",
  "/interviews/questions/[id]",
  "/interviews/questions/new",
  "/new",
  "/orgs/new",
  "/rooms/[roomId]",
  "/settings",
  "/settings/account",
  "/settings/agents",
  "/settings/ai",
  "/settings/audit",
  "/settings/export",
  "/settings/members",
  "/settings/policies",
  "/settings/preferences",
  "/settings/security",
  "/settings/sso",
  "/settings/usage",
  "/settings/webhooks",
] as const;
export type WebPage = (typeof WEB_PAGES)[number] | "other";

/** The page an address belongs to. One written out in full comes before a pattern: /interviews/new isn't an interview called "new". */
export function webPage(pathname: string): WebPage {
  const path = pathname.replace(/\/+$/, "") || "/";
  const exact = WEB_PAGES.find((page) => page === path);
  if (exact) return exact;
  const parts = path.split("/");
  return WEB_PAGES.find((page) => {
    const wanted = page.split("/");
    return wanted.length === parts.length && wanted.every((part, i) => (part.startsWith("[") ? parts[i] !== "" : part === parts[i]));
  }) ?? "other";
}
