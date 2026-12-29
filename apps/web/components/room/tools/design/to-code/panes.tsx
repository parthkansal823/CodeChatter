/** The design's own picture, and the page the AI wrote for it, each drawn whole and as large as fits: side by side, they show what's different. */
"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

import { previewDocument } from "./answer";

type Size = { width: number; height: number };

function Pane({ title, width, height, children }: Size & { title: string; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0);
  useEffect(() => {
    const element = box.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width: roomWide, height: roomHigh } = entry!.contentRect;
      setScale(Math.min(1, roomWide / width, roomHigh / height));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [width, height]);
  return (
    <section aria-label={title} className="grid min-w-0 gap-1.5">
      <h3 className="text-xs font-medium">{title}</h3>
      <div className="h-56 rounded-md border bg-chrome p-3 sm:h-80">
        <div ref={box} className="flex size-full items-center justify-center overflow-hidden">
          <div className="shrink-0 overflow-hidden" style={{ width: width * scale, height: height * scale }}>
            <div className="origin-top-left" style={{ width, height, transform: `scale(${scale})` }}>
              {children}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

export function DesignPicture({ svg, name, ...size }: Size & { svg: string; name: string }) {
  return (
    <Pane title="The design" {...size}>
      {/* Drawn here from the design itself; next/image can't optimise it. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`} alt={`${name}, as it's drawn`} className="size-full bg-background" />
    </Pane>
  );
}

/** `inert`: a link in the page would otherwise take the frame to another site when it's clicked. */
export function PagePreview({ html, ...size }: Size & { html: string }) {
  return (
    <Pane title="The code's page" {...size}>
      <div role="img" aria-label="Preview of the code" className="size-full">
        <iframe title="Preview of the code" inert sandbox="" referrerPolicy="no-referrer" srcDoc={previewDocument(html)} className="size-full border-0 bg-white" />
      </div>
    </Pane>
  );
}
