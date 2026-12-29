/** A room's page at the address its author chose (Docs, Share): /p/acme/onboarding. The API says which page that is, and whether it's published. */
import { PageAddress } from "@codechatter/contracts";
import type { Metadata } from "next";

import { PublishedPageView } from "@/components/published/published-page";

export const metadata: Metadata = {
  title: "Published page",
  // It's for those who were given its address, not for search engines or the sites the page links to.
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function AddressedRoute({ params }: { params: Promise<{ room: string; page: string }> }) {
  // The names are those of the long link's route, which Next wants to be the same: here the first is whose address it is, and the second its name.
  const { room, page } = await params;
  const address = PageAddress.safeParse({ space: room, name: page });
  return <PublishedPageView path={address.success ? `/api/published-at/${address.data.space}/${address.data.name}` : null} />;
}
