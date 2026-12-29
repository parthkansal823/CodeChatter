/** What the instance admin's tabs share: how a time and a failure read, and a request that failed. */
"use client";

import { notFound } from "next/navigation";

import { Button } from "@/components/ui/button";
import { ApiError } from "@/lib/api";

export const date = (value: string | null) => value ? new Date(value).toLocaleString() : "Not recorded";
export const failure = (error: unknown) => error instanceof ApiError ? error.detail : "Couldn't complete this request. Try again.";

/** Someone who stopped being an admin meanwhile is told the page isn't there, as everybody else is. */
export function RequestError({ error, retry }: { error: unknown; retry: () => void }) {
  if (error instanceof ApiError && [401, 403, 404].includes(error.status)) notFound();
  return <div className="grid justify-items-start gap-2" role="alert"><p>{failure(error)}</p><Button variant="outline" size="sm" onClick={retry}>Try again</Button></div>;
}
