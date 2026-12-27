/**
 * What starts a pipeline by itself. The file says what (`on`), and someone turns it on here, as a file can come from anywhere: a pull, an import, the AI. What
 * it said then is what counts, until a run reads the file again or someone presses Update.
 */
"use client";

import { sameStarts, startsProblem, type PipelineFile, type PipelineStartsInput, type PipelineStartsView } from "@codechatter/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useRoom } from "@/components/room/room-context";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { api } from "@/lib/api";

import { startsInWords } from "./model";
import { failure, when } from "./shared";

export const startsKey = (roomId: string) => ["pipelines", roomId, "starts"] as const;

export function useStarts() {
  const { room } = useRoom();
  return useQuery({ queryKey: startsKey(room.id), queryFn: () => api<PipelineStartsView[]>(`/api/rooms/${room.id}/pipelines/starts`), staleTime: 0, retry: false, refetchInterval: 30_000 });
}

export function Starts({ pipeline }: { pipeline: PipelineFile }) {
  const { room } = useRoom();
  const queryClient = useQueryClient();
  const starts = useStarts();
  const kept = starts.data?.find((one) => one.path === pipeline.path) ?? null;
  const set = useMutation({
    mutationFn: (input: PipelineStartsInput) => api<PipelineStartsView>(`/api/rooms/${room.id}/pipelines/starts`, { method: "POST", json: input }),
    onSuccess: (view) => queryClient.setQueryData<PipelineStartsView[]>(startsKey(room.id), (all = []) => [...all.filter((one) => one.path !== view.path), ...(view.enabled ? [view] : [])]),
    onSettled: () => queryClient.invalidateQueries({ queryKey: startsKey(room.id) }),
  });

  const on = Boolean(kept?.enabled);
  const wrong = pipeline.on ? startsProblem(pipeline.on) : null;
  // A file that says nothing about it has nothing to turn on.
  if (!pipeline.on && !kept) {
    return (
      <p className="text-xs text-muted-foreground">
        Runs when someone presses Run. To have it start by itself, add <code className="font-mono text-[11px]">on:</code> to its file.
      </p>
    );
  }
  const words = startsInWords(on ? kept!.on : (pipeline.on ?? kept!.on));
  const changed = on && pipeline.on && !wrong && !sameStarts(pipeline.on, kept!.on);
  const problem = set.error ? failure(set.error) : (wrong ?? kept?.problem);
  return (
    <div className="grid gap-1 rounded-lg border bg-panel px-3 py-2 text-xs">
      <div className="flex items-start gap-3">
        <div className="grid min-w-0 flex-1 gap-0.5">
          <label htmlFor="pipeline-starts" className="font-medium">
            Start by itself
          </label>
          <p id="pipeline-starts-words" className="text-muted-foreground [overflow-wrap:anywhere]">
            {words.length ? `${words.join(", or ").replace(/^./, (letter) => letter.toUpperCase())}.` : "Its file doesn't say when."}
            {on && kept?.nextRunAt ? ` Next: ${when(kept.nextRunAt)}.` : ""}
          </p>
        </div>
        <Switch
          id="pipeline-starts"
          size="sm"
          aria-describedby="pipeline-starts-words"
          checked={on}
          disabled={starts.isPending || set.isPending || (!on && (!pipeline.on || Boolean(wrong)))}
          onCheckedChange={(checked) => set.mutate(checked && pipeline.on ? { enabled: true, path: pipeline.path, on: pipeline.on } : { enabled: false, path: pipeline.path })}
        />
      </div>
      {changed && (
        <p className="flex flex-wrap items-center gap-2">
          The file says something else now: {startsInWords(pipeline.on!).join(", or ")}.
          <Button size="xs" variant="outline" disabled={set.isPending} onClick={() => set.mutate({ enabled: true, path: pipeline.path, on: pipeline.on! })}>
            Update
          </Button>
        </p>
      )}
      {problem && (
        <p role="alert" className="text-destructive">
          {problem}
        </p>
      )}
    </div>
  );
}
