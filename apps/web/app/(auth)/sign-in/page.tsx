import type { Metadata } from "next";

import { SignInForm } from "@/components/auth/sign-in-form";
import { SsoDoor } from "@/components/auth/sso-door";
import { InvitationAuth } from "@/components/settings/members/invitation-auth";
import { safeReturnTo } from "@/lib/safe-return";
import { getMeta } from "@/lib/server-api";

export const metadata: Metadata = { title: "Sign in" };

export default async function SignInPage({ searchParams }: { searchParams: Promise<{ returnTo?: string | string[]; sso?: string | string[]; error?: string | string[] }> }) {
  const [{ returnTo, sso, error }, meta] = await Promise.all([searchParams, getMeta()]);
  const destination = safeReturnTo(typeof returnTo === "string" ? returnTo : undefined);
  const problem = typeof error === "string" ? error : undefined;
  if (typeof sso === "string" && sso) return <SsoDoor domain={sso.slice(0, 253).toLowerCase()} returnTo={destination} problem={problem} />;
  if (destination.startsWith("/invite/")) return <InvitationAuth mode="sign-in" returnTo={destination} google={meta.auth.google} github={meta.auth.github} showUnconfigured={process.env.NODE_ENV !== "production"} />;
  return <SignInForm
      returnTo={destination}
      problem={problem}
      google={meta.auth.google}
      github={meta.auth.github}
      showUnconfigured={process.env.NODE_ENV !== "production"}
    />;
}
