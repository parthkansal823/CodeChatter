"use client";

import { AUTH_TYPES, type AuthType } from "@codechatter/contracts";

import { Label } from "@/components/ui/label";

import { AuthField } from "./auth-field";
import { CompactSelect } from "./compact-select";
import { setAuth, type RequestData } from "./model";
import { OAuthFields } from "./oauth-fields";
import { Segmented } from "./segmented";
import { useStudio } from "./studio-context";

const LABELS: Record<AuthType, string> = { none: "No auth", bearer: "Bearer token", basic: "Basic auth", apiKey: "API key", oauth2: "OAuth 2.0" };

export function AuthEditor({ request }: { request: RequestData }) {
  const { doc, canEdit } = useStudio();
  const auth = request.auth;

  return (
    <div className="grid max-w-xl gap-3 p-3">
      <div className="grid gap-1">
        <Label className="text-xs text-muted-foreground">Type</Label>
        <CompactSelect
          label="Auth type"
          value={auth.type}
          onChange={(type) => setAuth(doc, request.id, { type })}
          options={AUTH_TYPES.map((id) => ({ id, label: LABELS[id] }))}
          disabled={!canEdit}
          className="w-48"
        />
      </div>
      {auth.type === "none" && <p className="text-sm text-muted-foreground">This request is sent without credentials. Auth you add here replaces an Authorization header from the Headers tab.</p>}
      {auth.type === "bearer" && <AuthField request={request} name="token" label="Token" sensitive />}
      {auth.type === "basic" && (
        <>
          <AuthField request={request} name="username" label="User name" />
          <AuthField request={request} name="password" label="Password" sensitive />
        </>
      )}
      {auth.type === "apiKey" && (
        <>
          <AuthField request={request} name="key" label="Key name" />
          <AuthField request={request} name="value" label="Key value" sensitive />
          <div className="grid gap-1">
            <Label className="text-xs text-muted-foreground">Send it in</Label>
            <Segmented
              label="Where to send the API key"
              options={[
                { id: "header", label: "Header" },
                { id: "query", label: "Query string" },
              ]}
              value={auth.in}
              onChange={(where) => setAuth(doc, request.id, { in: where })}
              disabled={!canEdit}
            />
          </div>
        </>
      )}
      {auth.type === "oauth2" && <OAuthFields request={request} />}
    </div>
  );
}
