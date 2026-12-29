"use client";

/** Everyone's status, as one list the whole page shares. `StatusKeeper` keeps it true; these read it. */
import { statusNow, type PersonStatus, type QuietHours, type StatusInput, type StatusList, type StatusNow } from "@codechatter/contracts";
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";

import { api } from "@/lib/api";

export const STATUSES = ["statuses"] as const;

export function useStatuses(): StatusList | undefined {
  // What changes comes over the socket, so the list is only asked for again when that was away.
  return useQuery({ queryKey: STATUSES, queryFn: () => api<StatusList>("/api/me/statuses"), staleTime: Infinity }).data;
}

/** Counts the moments when someone's quiet time began or ended: what's known of them is the same as before, and means something else. */
let passed = 0;
const watching = new Set<() => void>();
const watch = (changed: () => void) => (watching.add(changed), () => void watching.delete(changed));
export function timePassed() {
  passed += 1;
  for (const changed of watching) changed();
}

/** Someone's status at this moment. People you share no room with, and those who've set nothing, are just available. */
export function useStatusOf(personId: string): StatusNow {
  useSyncExternalStore(watch, () => passed, () => 0);
  return statusNow(useStatuses()?.[personId]);
}

/** Asks for the list anew. An answer still on its way was read before now, so it's dropped, not waited for. */
export async function askAgain(client: QueryClient) {
  await client.cancelQueries({ queryKey: STATUSES });
  await client.invalidateQueries({ queryKey: STATUSES });
}

export function keepStatus(client: QueryClient, personId: string, status: PersonStatus) {
  client.setQueryData<StatusList>(STATUSES, (list) => (list ? { ...list, [personId]: status } : list));
  // A list on its way may be from before this change, and would undo it (or, on a page just opened, never have it).
  if (client.isFetching({ queryKey: STATUSES })) void askAgain(client);
}

const QUIET_HOURS = ["quiet-hours"] as const;
type Kept = { hours: QuietHours | null };

/** Your own schedule for Do not disturb: null without one. */
export const useQuietHours = () => useQuery({ queryKey: QUIET_HOURS, queryFn: ({ signal }) => api<Kept>("/api/me/quiet-hours", { signal }) });

export function useSetQuietHours() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (hours: QuietHours) => api<Kept>("/api/me/quiet-hours", { method: "PUT", json: hours }),
    // What it makes of your status comes over the socket, as it does to everyone else.
    onSuccess: (kept) => client.setQueryData(QUIET_HOURS, kept),
  });
}

export function useSetStatus(meId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (status: StatusInput) => api<PersonStatus>("/api/me/status", { method: "PUT", json: status }),
    onSuccess: (status) => keepStatus(client, meId, status),
  });
}
