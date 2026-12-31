"use client";

import type { RequestAuth } from "@codechatter/contracts";
import { TriangleAlert } from "lucide-react";
import { useId } from "react";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import { setAuth, type RequestData } from "./model";
import { useStudio } from "./studio-context";

type TextField = { [K in keyof RequestAuth]: string extends RequestAuth[K] ? K : never }[keyof RequestAuth];

/** One line of the Auth tab. A `sensitive` one says so when a password or key is typed straight into it: everybody in the room sees the shared request. */
export function AuthField({ request, name, label, sensitive, placeholder }: { request: RequestData; name: TextField; label: string; sensitive?: boolean; placeholder?: string }) {
  const { doc, canEdit } = useStudio();
  const id = useId();
  const value = request.auth[name];
  const literal = sensitive && value.trim() !== "" && !value.includes("{{");
  return (
    <div className="grid gap-1">
      <Label htmlFor={id} className="text-xs text-muted-foreground">
        {label}
      </Label>
      <Input
        id={id}
        value={value}
        readOnly={!canEdit}
        spellCheck={false}
        autoComplete="off"
        placeholder={placeholder}
        onChange={(event) => setAuth(doc, request.id, { [name]: event.target.value })}
        aria-describedby={literal ? `${id}-warning` : undefined}
        className="h-7 font-mono text-sm md:text-sm"
      />
      {literal && (
        <p id={`${id}-warning`} className="flex items-start gap-1.5 text-xs text-warning">
          <TriangleAlert className="mt-0.5 size-3 shrink-0" aria-hidden />
          <span>This is saved in the shared collection and visible to everyone in the room. Use a {"{{variable}}"} and mark it secret in Environments.</span>
        </p>
      )}
    </div>
  );
}
