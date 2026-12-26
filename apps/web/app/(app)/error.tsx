"use client";

/** One page broke: the sidebar still works. */
import { PageError, type ErrorProps } from "@/components/app/page-error";

export default function AppError(props: ErrorProps) {
  return <PageError {...props} />;
}
