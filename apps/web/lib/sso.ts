/** Signing in through an organisation's own identity provider (contracts/org-sso.ts; the rules are in packages/auth sso.ts). */
import type { SsoFor } from "@codechatter/contracts";

import { api } from "./api";

/** What went wrong on the way, by the code in the address. The provider's own words are never shown: anyone can write them in a link. */
export function ssoProblem(code: string | undefined): string | null {
  switch (code?.toUpperCase()) {
    case undefined:
    case "":
      return null;
    case "SSO_REQUIRED":
      return "Your organisation asks its members to sign in with single sign-on.";
    case "SSO_SIGN_UP":
      return "Your organisation has single sign-on. Use it to make your account.";
    case "SSO_WRONG_DOMAIN":
      return "That account's email address isn't one of the organisation's. Sign in there with your work account.";
    case "SSO_EMAIL_UNVERIFIED":
      return "Your organisation's sign-in says your email address isn't confirmed. Confirm it there, or ask whoever looks after it.";
    case "SSO_OTHER_PERSON":
      return "Your email address is already connected to someone else's account there. Ask an owner of the organisation to remove the old member first.";
    case "SSO_SIGN_IN_FIRST":
      return "Your account has two-factor sign-in on. Sign in as usual, then connect single sign-on in Settings, Preferences.";
    case "SSO_TAKEN_OUT":
      return "Your organisation has taken you out of CodeChatter. Ask whoever looks after your account there.";
    case "SSO_GONE":
      return "That organisation doesn't use single sign-on any more. Sign in another way.";
    case "ACCESS_DENIED":
      return "The sign-in was cancelled. Try again.";
    case "ACCOUNT_NOT_LINKED":
      return "There's already an account with that email address. Sign in the way you did before.";
    case "STATE_MISMATCH":
    case "INVALID_STATE":
    case "STATE_NOT_FOUND":
      return "That took too long, or began in another browser. Try again.";
    case "INVALID_PROVIDER":
      return "Your organisation's sign-in didn't give an answer we can use. Try again, or tell whoever looks after it.";
    default:
      return "Couldn't sign you in. Try again.";
  }
}

export const domainOf = (email: string): string => email.trim().toLowerCase().split("@").at(-1) ?? "";
export const ssoFor = (domain: string): Promise<SsoFor> => api<SsoFor>(`/api/sso/for?domain=${encodeURIComponent(domain)}`);
/** Our page that goes on to a domain's sign-in. */
export const ssoPage = (domain: string, returnTo: string): string => `/sign-in?${new URLSearchParams({ sso: domain, ...(returnTo !== "/dashboard" && { returnTo }) })}`;

/** Leaves for the provider's page. Comes back to `returnTo`, or to `errorPage` with a code (ssoProblem). */
export async function startSso({ providerId, returnTo, errorPage, email }: { providerId: string; returnTo: string; errorPage: string; email?: string }): Promise<void> {
  const { url } = await api<{ url: string }>("/api/auth/sign-in/sso", { method: "POST", json: { providerId, callbackURL: returnTo, errorCallbackURL: errorPage, ...(email && { loginHint: email }) } });
  window.location.assign(url);
}
