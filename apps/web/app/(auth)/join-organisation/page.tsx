/** Where the link in "Join Acme on CodeChatter" goes: it joins once a signed-in person presses the button, as mail scanners open links too. */
import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { JoinFromEmail } from "@/components/settings/members/join-from-email";
import type { Me } from "@/lib/me";
import { serverApi } from "@/lib/server-api";

export const metadata: Metadata = { title: "Join an organisation", referrer: "no-referrer" };

export default async function JoinOrganisationPage({ searchParams }: { searchParams: Promise<{ token?: string | string[] }> }) {
  const { token } = await searchParams;
  const said = typeof token === "string" ? token : "";
  const me = await serverApi<Me>("/api/me");
  if (!me) redirect(`/sign-in?returnTo=${encodeURIComponent(`/join-organisation?token=${encodeURIComponent(said)}`)}`);
  return <JoinFromEmail token={said} email={me.user.email} />;
}
