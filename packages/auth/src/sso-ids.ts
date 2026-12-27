/** How an organisation's single sign-on is named among the ways someone can sign in: in their accounts, their sign-ins, and the address the provider sends them back to. */
const PREFIX = "sso-";
export const ssoProviderId = (orgId: string): string => `${PREFIX}${orgId}`;
export const ssoOrgId = (providerId: unknown): string | null => (typeof providerId === "string" && providerId.startsWith(PREFIX) && providerId.length > PREFIX.length ? providerId.slice(PREFIX.length) : null);
