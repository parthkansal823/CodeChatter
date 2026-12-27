/** What an identity provider says about itself (OpenID Connect discovery), read once when an organisation connects it. */
import { z } from "zod";

import { AddressRefusedError, checkAddress, internetFetch } from "../ai/internet-fetch.js";

/** Why a provider can't be used, for the owner who typed it. */
export class ProviderRefusedError extends Error {}

export type Endpoints = { authorization: string; token: string; userInfo: string | null; jwks: string; tokenAuth: "client_secret_basic" | "client_secret_post" };

const TIMEOUT_MS = 10_000;
const MAX_CHARS = 256 * 1024;
const url = z.url({ protocol: /^https?$/ }).max(2000);
const Description = z.object({
  issuer: z.string().max(500),
  authorization_endpoint: url,
  token_endpoint: url,
  userinfo_endpoint: url.optional(),
  jwks_uri: url,
  response_types_supported: z.array(z.string()).optional(),
  token_endpoint_auth_methods_supported: z.array(z.string()).optional(),
});

const bare = (issuer: string) => issuer.replace(/\/+$/, "");

/** The addresses to use, from a description of `issuer`. The issuer comes back as the provider writes it: that's what's in its answers. */
export function readDescription(issuer: string, said: unknown): { issuer: string; endpoints: Endpoints } {
  const read = Description.safeParse(said);
  if (!read.success) throw new ProviderRefusedError("That address answers, but not as an OpenID Connect provider. Check the issuer address: it's often called the “issuer” or “authority”.");
  const it = read.data;
  if (/\{[^}]*\}/.test(it.issuer)) throw new ProviderRefusedError("That address is for any company's accounts. Use the one with your own tenant's ID in it.");
  if (bare(it.issuer) !== bare(issuer)) throw new ProviderRefusedError(`That provider calls itself ${it.issuer.slice(0, 200)}. Use exactly that as the issuer address.`);
  if (it.response_types_supported && !it.response_types_supported.some((type) => type === "code")) throw new ProviderRefusedError("That provider doesn't offer the authorization code flow, which CodeChatter uses.");
  const ways = it.token_endpoint_auth_methods_supported ?? ["client_secret_basic"];
  const tokenAuth = ways.includes("client_secret_basic") ? "client_secret_basic" : ways.includes("client_secret_post") ? "client_secret_post" : null;
  if (!tokenAuth) throw new ProviderRefusedError("That provider doesn't take a client secret, which CodeChatter uses.");
  return { issuer: it.issuer, endpoints: { authorization: it.authorization_endpoint, token: it.token_endpoint, userInfo: it.userinfo_endpoint ?? null, jwks: it.jwks_uri, tokenAuth } };
}

/** Asks the provider, and checks every address it gives: this server will call them, and people are sent to one. */
export async function discover(issuer: string, hosts: readonly string[]): Promise<{ issuer: string; endpoints: Endpoints }> {
  const address = `${bare(issuer)}/.well-known/openid-configuration`;
  let said: unknown;
  try {
    const answer = await internetFetch(hosts)(address, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!answer.ok) throw new ProviderRefusedError(`${new URL(issuer).host} has no provider at that address (it answered ${answer.status}). Check the issuer address.`);
    const text = await answer.text();
    said = text.length <= MAX_CHARS ? (JSON.parse(text) as unknown) : null;
  } catch (error) {
    if (error instanceof ProviderRefusedError) throw error;
    if (error instanceof AddressRefusedError) throw new ProviderRefusedError(error.message);
    throw new ProviderRefusedError(error instanceof SyntaxError ? "That address answers, but not as an OpenID Connect provider. Check the issuer address." : `${new URL(issuer).host} didn't answer. Check the issuer address, and that it can be reached from the internet.`);
  }
  const found = readDescription(issuer, said);
  const { authorization, token, userInfo, jwks } = found.endpoints;
  for (const one of [authorization, token, userInfo, jwks]) {
    if (!one) continue;
    await checkAddress(one, hosts).catch((error: unknown) => {
      throw error instanceof AddressRefusedError ? new ProviderRefusedError(error.message) : error;
    });
  }
  return found;
}
