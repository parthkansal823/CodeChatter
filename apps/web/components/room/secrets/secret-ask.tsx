"use client";

import { secretsToPeople, swapSecrets, type SecretPlace } from "@codechatter/contracts";
import { KeyRound } from "lucide-react";
import { useState } from "react";
import type * as Y from "yjs";

import { Button } from "@/components/ui/button";

import { roomSecrets } from "./secret-marks";

/** Before a message or a comment goes out: whether it has a key or password in it, by its shape or because the room's .env has it. */
export function useSecretAsk(doc: Y.Doc, send: (text: string) => void) {
  const [asking, setAsking] = useState<{ text: string; places: SecretPlace[] } | null>(null);
  return {
    asking,
    /** True when it may go now. Otherwise the person is asked first. */
    clear(text: string): boolean {
      const places = secretsToPeople(text, roomSecrets(doc));
      setAsking(places.length ? { text, places } : null);
      return places.length === 0;
    },
    edited: () => setAsking(null),
    sendHidden() {
      if (asking) send(swapSecrets(asking.text, asking.places, (_, what) => `[hidden: ${what}]`));
      setAsking(null);
    },
    sendAnyway() {
      if (asking) send(asking.text);
      setAsking(null);
    },
  };
}

/** The question itself, over the box it was written in. `where` says who would see it. */
export function SecretAsk({ ask, where }: { ask: ReturnType<typeof useSecretAsk>; where: string }) {
  if (!ask.asking) return null;
  const { places } = ask.asking;
  const names = [...new Set(places.map((place) => place.what))];
  return (
    <div role="alert" aria-label="A secret in your message" className="mb-1.5 grid gap-2 rounded-md bg-warning-soft p-2 text-xs">
      <p className="flex gap-1.5">
        <KeyRound className="mt-0.5 size-3.5 shrink-0 text-warning" aria-hidden />
        <span>
          <span className="font-medium">{places.length === 1 ? "There’s a secret in this" : `There are ${places.length} secrets in this`}</span> (
          <span className="break-all">{names.slice(0, 3).join(", ")}</span>
          {names.length > 3 && ` and ${names.length - 3} more`}). {where}
        </span>
      </p>
      <div className="flex flex-wrap gap-1.5">
        <Button type="button" size="xs" autoFocus onClick={ask.sendHidden}>
          Hide it and send
        </Button>
        <Button type="button" size="xs" variant="outline" onClick={ask.sendAnyway}>
          Send it as it is
        </Button>
      </div>
    </div>
  );
}
