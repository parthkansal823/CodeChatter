/** How an organisation's single sign-on is named among the ways someone can sign in: in their accounts, their sign-ins, and the address the provider sends them back to. */
const PREFIX = "sso-";
export const ssoProviderId = (orgId: string): string => `${PREFIX}${orgId}`;
export const ssoOrgId = (providerId: unknown): string | null => (typeof providerId === "string" && providerId.startsWith(PREFIX) && providerId.length > PREFIX.length ? providerId.slice(PREFIX.length) : null);

/** The domain of a plain address, in lower case. Null for anything with more than one @, which programs read differently. */
export function domainOf(email: unknown): string | null {
  if (typeof email !== "string") return null;
  const parts = email.trim().toLowerCase().split("@");
  return parts.length === 2 && parts[0] && parts[1] ? parts[1] : null;
}
