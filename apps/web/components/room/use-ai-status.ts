/** Whether the AI can be used in this room: set up on the server or by the room's organisation, and not turned off by its policies. */
"use client";

import { AI_OFF_BY_POLICY, type AiStatus } from "@codechatter/contracts";
import { useQuery } from "@tanstack/react-query";

import { useRoom } from "@/components/room/room-context";
import { api } from "@/lib/api";

/** GET /api/ai/status for this room, one query for everything that asks. */
export function useAiStatus() {
  const { room } = useRoom();
  const allowed = room.policy.ai;
  return useQuery({
    queryKey: ["ai-status", room.id],
    queryFn: () => api<AiStatus>(`/api/ai/status?room=${encodeURIComponent(room.id)}`),
    staleTime: 60_000,
    select: (status): AiStatus => (allowed ? status : { ...status, configured: false, problem: AI_OFF_BY_POLICY }),
  });
}
