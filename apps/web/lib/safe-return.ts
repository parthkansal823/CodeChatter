const HERE = "https://here.invalid";

/**
 * Where to send someone after sign-in. Only same-site paths are allowed:
 * "//evil.com" and "https://evil.com" would turn returnTo into an open
 * redirect. (v1 lost the destination entirely, e.g. invite links.)
 */
export function safeReturnTo(value: string | null | undefined, fallback = "/dashboard"): string {
  if (!value?.startsWith("/")) return fallback;
  // Read as a browser reads it: it drops tabs and line breaks and takes "\" for "/", so "/<tab>/evil.com" is another site too.
  const page = URL.parse(value, HERE);
  // "/.//evil.com" is this site's "//evil.com", which is another site for whoever is given it next.
  if (page?.origin !== HERE || page.pathname.startsWith("//")) return fallback;
  return `${page.pathname}${page.search}${page.hash}`;
}
