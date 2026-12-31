/**
 * The tokens of requests that use OAuth 2.0. They're this person's, for this tab: kept in its session storage, never in the shared request, and gone with the tab.
 * One that has run out is asked for again without a word, except where somebody has to sign in.
 */
import {
  authorizeUrl,
  isFresh,
  oauthKey,
  readToken,
  refusalText,
  tokenRequest,
  type HttpSendInput,
  type HttpSendResult,
  type OAuthSetup,
  type OAuthToken,
  type TokenWish,
} from "@codechatter/contracts";

import { getOAuthToken, setOAuthToken, type TokenPlace } from "./local-store";

/** Why there's no token, in words for the person. */
export class NoTokenError extends Error {}

type Send = (input: HttpSendInput) => Promise<HttpSendResult>;

const CHANNEL = "cc-oauth";
const SIGN_IN_WITHIN_MS = 10 * 60_000;

/** Where a provider sends people back to: they add it to their app there. */
export const redirectUri = () => `${window.location.origin}/frames/oauth`;

async function ask(place: TokenPlace, setup: OAuthSetup, send: Send, wish: TokenWish, kept: OAuthToken | null = null): Promise<OAuthToken> {
  const result = await send(tokenRequest(setup, wish));
  const said = readToken(result, Date.now());
  if (!said.ok) {
    // One the server won't take any more is no use. When it couldn't be asked, it may still be.
    if (wish.with === "refresh" && result.ok && result.status < 500) setOAuthToken(place, oauthKey(setup), null);
    throw new NoTokenError(said.message);
  }
  // Many servers give a refresh token once.
  const token = { ...said.token, refresh: said.token.refresh ?? kept?.refresh ?? null };
  setOAuthToken(place, oauthKey(setup), token);
  return token;
}

async function renew(place: TokenPlace, setup: OAuthSetup, send: Send): Promise<OAuthToken> {
  const kept = getOAuthToken(place, oauthKey(setup));
  if (kept?.refresh) {
    try {
      return await ask(place, setup, send, { with: "refresh", refresh: kept.refresh }, kept);
    } catch (error) {
      if (!(error instanceof NoTokenError) || getOAuthToken(place, oauthKey(setup))) throw error;
    }
  }
  if (setup.grant === "authorizationCode") throw new NoTokenError(kept ? "Your sign-in has run out. Sign in again in the Auth tab." : "Sign in first, in the Auth tab.");
  return ask(place, setup, send, { with: "grant" });
}

/** Two sends at once ask once: a refresh token may only work one time. */
const renewing = new Map<string, Promise<OAuthToken>>();

/** A token that can be sent now. */
export async function tokenFor(place: TokenPlace, setup: OAuthSetup, send: Send, signal?: AbortSignal): Promise<OAuthToken> {
  const kept = getOAuthToken(place, oauthKey(setup));
  if (kept && isFresh(kept, Date.now())) return kept;
  const id = JSON.stringify([place.roomId, place.userId, place.envKey, oauthKey(setup)]);
  const asked = renewing.get(id) ?? renew(place, setup, send).finally(() => renewing.delete(id));
  renewing.set(id, asked);
  return signal ? Promise.race([asked, aborted(signal)]) : asked;
}

/** A new one, whatever is kept: for the button in the Auth tab. */
export const newToken = (place: TokenPlace, setup: OAuthSetup, send: Send): Promise<OAuthToken> => ask(place, setup, send, { with: "grant" });

function aborted(signal: AbortSignal): Promise<never> {
  return new Promise((_, reject) => {
    const stop = () => reject(new DOMException("Cancelled.", "AbortError"));
    if (signal.aborted) stop();
    else signal.addEventListener("abort", stop, { once: true });
  });
}

const base64Url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const random = (bytes: number) => base64Url(crypto.getRandomValues(new Uint8Array(bytes)));

/** PKCE. Browsers hash only on https and localhost; elsewhere the code is still tied to this tab, unhashed. */
async function pkce(): Promise<{ verifier: string; challenge: string; method: "S256" | "plain" }> {
  const verifier = random(32);
  if (!globalThis.crypto.subtle) return { verifier, challenge: verifier, method: "plain" };
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return { verifier, challenge: base64Url(new Uint8Array(hash)), method: "S256" };
}

/**
 * Has the person sign in, in a window of its own, and gets the token. Call it straight from the click, or browsers block the window. It can't be told that the
 * window was closed: a provider's page may cut itself off from who opened it.
 */
export async function signIn(place: TokenPlace, setup: OAuthSetup, send: Send, signal: AbortSignal): Promise<OAuthToken> {
  const popup = window.open("", "_blank", "popup,width=520,height=720");
  if (!popup) throw new NoTokenError("Your browser blocked the sign-in window. Allow pop-ups for this site and try again.");
  // The provider's page isn't ours: it gets no hold on this one.
  popup.opener = null;
  const channel = new BroadcastChannel(CHANNEL);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const { verifier, challenge, method } = await pkce();
    const state = random(16);
    const back = redirectUri();
    const answered = new Promise<{ code: string; error: string; description: string }>((resolve, reject) => {
      channel.onmessage = ({ data }: MessageEvent<{ state?: unknown; code?: unknown; error?: unknown; description?: unknown }>) => {
        if (data?.state === state) resolve({ code: String(data.code ?? ""), error: String(data.error ?? ""), description: String(data.description ?? "") });
      };
      timer = setTimeout(() => reject(new NoTokenError("Nobody signed in for ten minutes. Try again.")), SIGN_IN_WITHIN_MS);
    });
    popup.location.replace(authorizeUrl(setup, { state, challenge, method, redirectUri: back }));
    const said = await Promise.race([answered, aborted(signal)]);
    if (said.error || !said.code) throw new NoTokenError(`The sign-in didn't work. ${refusalText(said.error || "nothing", said.description)}`);
    return await ask(place, setup, send, { with: "code", code: said.code, verifier, redirectUri: back });
  } catch (error) {
    popup.close();
    throw error;
  } finally {
    clearTimeout(timer);
    channel.close();
  }
}
