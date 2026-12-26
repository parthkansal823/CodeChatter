"use client";

/** The root layout broke, so there's no theme and no styles to count on: the browser's own colours, light or dark as the computer is. */
import { useEffect } from "react";

import { errorReference } from "@/lib/page-error";
import { reportError } from "@/lib/telemetry";

export default function GlobalError({ error }: { error: unknown; retry: () => void }) {
  useEffect(() => reportError(error), [error]);
  const reference = errorReference(error);
  return (
    <html lang="en" style={{ colorScheme: "light dark", background: "Canvas", color: "CanvasText", fontFamily: "system-ui, sans-serif" }}>
      <body style={{ minHeight: "100dvh", margin: 0, display: "grid", placeContent: "center", padding: "1.5rem", textAlign: "center" }}>
        <title>CodeChatter stopped working</title>
        <h1 style={{ fontSize: "1.25rem" }}>CodeChatter stopped working</h1>
        <p>It’s our mistake, not yours. Your rooms and their files are safe.</p>
        {reference && <p>Reference for support: {reference}</p>}
        <p>
          <button type="button" style={{ font: "inherit", padding: "0.5rem 1rem" }} onClick={() => location.reload()}>
            Reload
          </button>
        </p>
      </body>
    </html>
  );
}
