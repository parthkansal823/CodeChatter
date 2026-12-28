"use client";

/** Everyone's status, as one list the whole page shares. `StatusKeeper` keeps it true; these read it. */
import { statusNow, type PersonStatus, type StatusInput, type StatusList, type StatusNow } from "@codechatter/contracts";
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";

import { api } from "@/lib/api";

export const STATUSES = ["statuses"] as const;

export function useStatuses(): StatusList | undefined {
  // What changes comes over the socket, so the list is only asked for again when that was away.
  return useQuery({ queryKey: STATUSES, queryFn: () => api<StatusList>("/api/me/statuses"), staleTime: Infinity }).data;
}

/** Someone's status at this moment. People you share no room with, and those who've set nothing, are just available. */
export function useStatusOf(personId: string): StatusNow {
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

export function useSetStatus(meId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (status: StatusInput) => api<PersonStatus>("/api/me/status", { method: "PUT", json: status }),
    onSuccess: (status) => keepStatus(client, meId, status),
  });
}
