"use client";

import { useMemo } from "react";

import { qrCode } from "@/lib/qr";
import { cn } from "@/lib/utils";

/** How wide the empty edge is that cameras need around a code. */
const EDGE = 4;

/** A text as a QR code, drawn on the page (lib/qr.ts). It's black on white in both themes, which is what phones' cameras expect. */
export function QrCode({ text, label, className }: { text: string; label: string; className?: string }) {
  const squares = useMemo(() => qrCode(text), [text]);
  if (!squares) return null;
  const size = squares.length + EDGE * 2;
  const drawn = squares.flatMap((row, y) => row.flatMap((dark, x) => (dark ? [`M${x + EDGE} ${y + EDGE}h1v1h-1z`] : []))).join("");
  return (
    <svg role="img" aria-label={label} viewBox={`0 0 ${size} ${size}`} shapeRendering="crispEdges" className={cn("rounded-md bg-white text-black", className)}>
      <path d={drawn} fill="currentColor" />
    </svg>
  );
}
