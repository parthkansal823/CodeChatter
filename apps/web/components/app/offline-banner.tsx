"use client";

/** Says so when the connection is gone. Next.js keeps checking, and goes on with whatever link was pressed once it's back. */
import { useOffline } from "next/offline";

import { Banner } from "@/components/ui/banner";

export function OfflineBanner() {
  const offline = useOffline();
  return (
    <div role="status" className={offline ? "px-5 pt-4 sm:px-8" : undefined}>
      {offline && (
        <Banner kind="warning" title="You’re offline">
          Pages you open will load when your connection is back.
        </Banner>
      )}
    </div>
  );
}
