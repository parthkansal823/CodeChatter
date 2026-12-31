"use client";

import { OAUTH_GRANTS, isFresh, oauthKey, oauthSetup, type OAuthGrant, type OAuthToken } from "@codechatter/contracts";
import { Copy, KeyRound, LoaderCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { copyText } from "@/lib/clipboard";

import { AuthField } from "./auth-field";
import { CompactSelect } from "./compact-select";
import { problemFrom } from "./execute";
import { setOAuthToken, useOAuthToken, type TokenPlace } from "./local-store";
import { setAuth, type RequestData } from "./model";
import { newToken, redirectUri, signIn } from "./oauth-session";
import { Segmented } from "./segmented";
import { sendRequest } from "./send-request";
import { useStudio } from "./studio-context";

const GRANTS: Record<OAuthGrant, { label: string; text: string }> = {
  clientCredentials: { label: "Client credentials", text: "The app signs in as itself, with its ID and secret. For one server calling another." },
  authorizationCode: { label: "Authorization code", text: "You sign in, in a window of your browser, and the app acts for you. Each person here signs in for themselves." },
  password: { label: "Password", text: "The app sends a user name and password. Only older servers still allow it." },
};

/** How a request gets its token, and the one you have. */
export function OAuthFields({ request }: { request: RequestData }) {
  const { doc, canEdit } = useStudio();
  const { grant, clientIn } = request.auth;
  const signsIn = grant === "authorizationCode";
  return (
    <>
      <div className="grid gap-1">
        <Label className="text-xs text-muted-foreground">How it gets a token</Label>
        <CompactSelect
          label="How it gets a token"
          value={grant}
          onChange={(next) => setAuth(doc, request.id, { grant: next })}
          options={OAUTH_GRANTS.map((id) => ({ id, label: GRANTS[id].label }))}
          disabled={!canEdit}
          className="w-48"
        />
        <p className="text-xs text-muted-foreground">{GRANTS[grant].text}</p>
      </div>
      {signsIn && <AuthField request={request} name="authUrl" label="Sign-in address" placeholder="https://accounts.example.com/oauth/authorize" />}
      <AuthField request={request} name="tokenUrl" label="Token address" placeholder="https://accounts.example.com/oauth/token" />
      <AuthField request={request} name="clientId" label="Client ID" />
      <AuthField request={request} name="clientSecret" label={signsIn ? "Client secret (if the app has one)" : "Client secret"} sensitive />
      {grant === "password" && (
        <>
          <AuthField request={request} name="username" label="User name" />
          <AuthField request={request} name="password" label="Password" sensitive />
        </>
      )}
      <AuthField request={request} name="scope" label="Scopes, with spaces between them (optional)" placeholder="read write" />
      <AuthField request={request} name="audience" label="Audience (optional)" />
      <div className="grid gap-1">
        <Label className="text-xs text-muted-foreground">Send the ID and secret in</Label>
        <Segmented
          label="Where to send the client ID and secret"
          options={[
            { id: "header", label: "Basic auth header" },
            { id: "body", label: "Form" },
          ]}
          value={clientIn}
          onChange={(where) => setAuth(doc, request.id, { clientIn: where })}
          disabled={!canEdit}
        />
      </div>
      {signsIn && <CallbackAddress />}
      <YourToken request={request} />
    </>
  );
}

function CallbackAddress() {
  const address = redirectUri();
  return (
    <div className="grid gap-1">
      <p className="text-xs text-muted-foreground">Callback address: add it to your app, where you sign up for its client ID</p>
      <div className="flex items-center gap-1">
        <code className="min-w-0 rounded-md bg-muted px-2 py-1 text-xs break-all">{address}</code>
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label="Copy the callback address"
          title="Copy the callback address"
          onClick={() => void copyText(address).then((ok) => (ok ? toast.success("Address copied") : toast.message(address)))}
        >
          <Copy aria-hidden />
        </Button>
      </div>
    </div>
  );
}

/** False once a token has run out, without anything else changing on the page. */
function useIsFresh(token: OAuthToken | null): boolean {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!token?.expiresAt) return;
    const timer = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(timer);
  }, [token]);
  return token !== null && isFresh(token, now);
}

const at = (time: number) => new Date(time).toLocaleString([], { hour: "numeric", minute: "2-digit", ...(time - Date.now() > 20 * 3600_000 && { day: "numeric", month: "short" }) });

function YourToken({ request }: { request: RequestData }) {
  const { roomId, user, envId, lookup, canSend } = useStudio();
  const { setup, problems } = oauthSetup(request.auth, lookup);
  const place: TokenPlace = { roomId, userId: user.id, envKey: envId };
  const key = oauthKey(setup);
  const token = useOAuthToken(place, key);
  const fresh = useIsFresh(token);
  const asking = useRef<AbortController | null>(null);
  const [waiting, setWaiting] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const signsIn = setup.grant === "authorizationCode";

  useEffect(() => () => asking.current?.abort(), []);

  const get = async () => {
    if (problems.length) return setProblem(problems.join(" "));
    const stop = new AbortController();
    asking.current = stop;
    setProblem(null);
    setWaiting(true);
    const send = (input: Parameters<typeof sendRequest>[1]) => sendRequest(roomId, input, null, null, stop.signal);
    try {
      await (signsIn ? signIn(place, setup, send, stop.signal) : newToken(place, setup, send));
    } catch (error) {
      if (!stop.signal.aborted) setProblem(problemFrom(error));
    } finally {
      if (asking.current === stop) asking.current = null;
      setWaiting(false);
    }
  };

  const state = !token
    ? signsIn
      ? "You aren't signed in."
      : "You don't have a token yet. Sending gets one by itself."
    : fresh
      ? `You have a token.${token.expiresAt ? ` It runs out at ${at(token.expiresAt)}${token.refresh || !signsIn ? ", and sending then gets a new one" : ""}.` : ""}`
      : `Your token has run out. ${token.refresh || !signsIn ? "Sending gets a new one by itself." : "Sign in again."}`;

  return (
    <section aria-label="Your token" className="grid gap-2 rounded-lg border bg-panel p-3">
      <p role="status" className="flex items-start gap-2 text-sm">
        {waiting ? <LoaderCircle className="mt-0.5 size-4 shrink-0 animate-spin" aria-hidden /> : <KeyRound className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />}
        <span>{waiting ? (signsIn ? "Sign in, in the window that opened." : "Getting a token…") : state}</span>
      </p>
      {problem && (
        <p role="alert" className="text-sm break-words text-destructive">
          {problem}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {waiting ? (
          <Button size="sm" variant="secondary" onClick={() => asking.current?.abort()}>
            Cancel
          </Button>
        ) : (
          <span title={canSend ? undefined : "You can look at this room but not send. Ask the owner for run access."}>
            <Button size="sm" variant="outline" disabled={!canSend} onClick={() => void get()}>
              {signsIn ? (token ? "Sign in again" : "Sign in") : token ? "Get a new token" : "Get a token"}
            </Button>
          </span>
        )}
        {token && !waiting && (
          <Button size="sm" variant="ghost" onClick={() => setOAuthToken(place, key, null)}>
            Forget it
          </Button>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        {signsIn && setup.authUrl && !problems.length && <>Signing in opens {new URL(setup.authUrl).host}. </>}
        Your token stays in this tab. Nobody else in the room gets it.
      </p>
    </section>
  );
}
