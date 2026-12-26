"use client";

/** Anything outside the app's own frame, or the frame itself: when the API can't be reached, there's nobody to show it for. */
import { PageError, type ErrorProps } from "@/components/app/page-error";
import { Logo } from "@/components/brand/logo";

export default function RootError(props: ErrorProps) {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-page">
      <Logo />
      <PageError {...props} />
    </main>
  );
}
