/** Proving that a domain is an organisation's own: a TXT record only whoever runs its DNS can add. */
import { Resolver } from "node:dns/promises";

const NAME = "_codechatter";
const VALUE = "codechatter-domain=";

export const proofOf = (domain: string, token: string): { name: string; value: string } => ({ name: `${NAME}.${domain}`, value: `${VALUE}${token}` });

/** The tokens in a domain's records now. Null when its DNS didn't answer, which says nothing about them. */
export async function tokensAt(domain: string, server: string): Promise<string[] | null> {
  const resolver = new Resolver({ timeout: 4000, tries: 2 });
  if (server) resolver.setServers([server]);
  try {
    // A long value comes in pieces.
    const records = await resolver.resolveTxt(`${NAME}.${domain}`);
    return records.map((pieces) => pieces.join("").trim()).filter((text) => text.startsWith(VALUE)).map((text) => text.slice(VALUE.length));
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return code === "ENOTFOUND" || code === "ENODATA" ? [] : null;
  }
}
