/** A room's page that was published to the web (Docs, Share): open to anyone with the link. The API checks the link; this page only shows what it gives. */
import { PageLink } from "@codechatter/contracts";
import type { Metadata } from "next";

import { PublishedPageView } from "@/components/published/published-page";

export const metadata: Metadata = {
  title: "Published page",
  // The link is what lets people in: it's for those it was sent to, not for search engines or the sites the page links to.
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function PublishedRoute({ params }: { params: Promise<{ room: string; page: string; token: string }> }) {
  const { room, page, token } = await params;
  // Only what can be a link is asked for: anything else in the address could lead to another of the API's own.
  const link = PageLink.safeParse({ roomId: room, pageId: page, token });
  return <PublishedPageView path={link.success ? `/api/published/${link.data.roomId}/${link.data.pageId}/${link.data.token}` : null} />;
}
