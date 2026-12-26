"use client";

/** A page that couldn't be shown: what that means for the person, and the button that deals with it. The error itself goes to the server's log. */
import { useQueryClient } from "@tanstack/react-query";
import { CloudOff, Hourglass, RefreshCw, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useEffect, useEffectEvent } from "react";

import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { errorReference, pageErrorKind } from "@/lib/page-error";
import { reportError } from "@/lib/telemetry";

/** The ones that pass by themselves, and how often to look. */
const AGAIN_AFTER_MS = { unreachable: 5_000, busy: 15_000 };

export type ErrorProps = { error: unknown; retry: () => void };

const SAYS = {
  stale: { icon: RefreshCw, title: "CodeChatter was updated", text: "This tab is from before the update. Reload it to carry on." },
  unreachable: { icon: CloudOff, title: "Can’t reach the server", text: "Check your connection. If it’s fine, the server may be restarting. This page keeps trying by itself." },
  busy: { icon: Hourglass, title: "Too much at once", text: "Your account asked the server for a lot in the last minute, from this tab or somewhere else. Wait a moment: this page tries again by itself." },
  broken: { icon: TriangleAlert, title: "This page stopped working", text: "It’s our mistake, not yours. Trying again often fixes it." },
};

/** `room`: say that the code is safe, which is the first thing anyone in a room will wonder. */
export function PageError({ error, retry, room = false }: ErrorProps & { room?: boolean }) {
  useEffect(() => reportError(error), [error]);
  const queries = useQueryClient();
  const kind = pageErrorKind(error);
  const { icon, title, text } = SAYS[kind];
  const reference = errorReference(error);
  const again = () => {
    // The answer that broke the page may still be kept, and would only break it again.
    void queries.resetQueries();
    retry();
  };
  const tryAgain = useEffectEvent(again);
  useEffect(() => {
    if (kind !== "unreachable" && kind !== "busy") return;
    const timer = setInterval(() => tryAgain(), AGAIN_AFTER_MS[kind]);
    return () => clearInterval(timer);
  }, [kind]);
  return (
    <div role="alert">
      <EmptyState
        as="h1"
        icon={icon}
        tone="slate"
        title={title}
        actions={
          <>
            <Button variant="brand" onClick={() => (kind === "stale" ? location.reload() : again())}>
              {kind === "stale" ? "Reload" : "Try again"}
            </Button>
            <Button variant="outline" asChild>
              <Link href="/dashboard">Go to your rooms</Link>
            </Button>
          </>
        }
      >
        <p>{text}</p>
        {room && <p>The room’s files are saved as you type, so your code is still there.</p>}
        {reference && (
          <p className="text-sm">
            Reference for support: <code className="select-all">{reference}</code>
          </p>
        )}
      </EmptyState>
    </div>
  );
}
