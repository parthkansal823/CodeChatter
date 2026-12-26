"use client";

/** A quick fade from one page to the next, with the browser's own view transitions. Without them, or with reduced motion, pages just change. */
import { usePathname } from "next/navigation";
import { ViewTransition, type ReactNode } from "react";

import "./page-transition.css";

export function PageTransition({ children }: { children: ReactNode }) {
  return (
    <ViewTransition key={usePathname()} default="none" enter="page-in" exit="page-out">
      <div>{children}</div>
    </ViewTransition>
  );
}
