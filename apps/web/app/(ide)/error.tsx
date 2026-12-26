"use client";

/** The room itself broke. */
import { PageError, type ErrorProps } from "@/components/app/page-error";
import { Logo } from "@/components/brand/logo";

export default function RoomError(props: ErrorProps) {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-page">
      <Logo />
      <PageError {...props} room />
    </main>
  );
}
