/** What an organisation's owners and admins should have a look at, and how it's set up. */
import { SecurityPage } from "@/components/settings/security";

export default async function Security({ searchParams }: { searchParams: Promise<{ org?: string | string[] }> }) {
  const { org } = await searchParams;
  // A notice or a mail says which organisation it's about, whichever is open now.
  return <SecurityPage orgId={typeof org === "string" ? org : null} />;
}
