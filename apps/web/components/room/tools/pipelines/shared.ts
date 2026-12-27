/** Small things the Pipelines tool's parts share. */
import type { PipelineInput } from "@codechatter/contracts";

import { ApiError } from "@/lib/api";

export type Ask = <T>(input: PipelineInput) => Promise<T>;
export const failure = (error: unknown): string => (error instanceof ApiError ? error.message : "Couldn't reach the server. Try again.");
export const when = (at: number | null): string => (at ? new Date(at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "–");
