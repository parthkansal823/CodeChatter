/** The Android SDK in a room with an Android project: its licence, which the room's owner reads and accepts here before Google's SDK is downloaded, the parts builds have got since, and whether the room is large enough for it, or for a Flutter one. */
"use client";

import { ANDROID_MEMORY_MB, type AndroidLicence, type AndroidStatus, hasAndroid, hasFlutter, phoneAppMemory, type SandboxStatus } from "@codechatter/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Download, FileText, Loader2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { AndroidApps } from "@/components/room/android-apps";
import { useRoom } from "@/components/room/room-context";
import { useProjectFiles } from "@/components/room/setup/project-files";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { api, ApiError } from "@/lib/api";
import { cn } from "@/lib/utils";

/** The licence's part and the apps that were built. `untilAccepted` is for where the licence is only in the way once it's accepted. */
export function AndroidSdk({ visible, untilAccepted = false }: { visible: boolean; untilAccepted?: boolean }) {
  const { room, doc, can } = useRoom();
  const needs = useProjectFiles(doc, phoneAppMemory);
  const android = useProjectFiles(doc, hasAndroid);
  const flutter = useProjectFiles(doc, hasFlutter);
  const [reading, setReading] = useState(false);
  const status = useQuery({
    queryKey: ["android", room.id],
    queryFn: () => api<AndroidStatus>(`/api/rooms/${room.id}/sandbox/android`),
    refetchInterval: visible ? 5000 : false,
    enabled: visible && android,
  });
  // The Ports panel's query, shared.
  const sandbox = useQuery({ queryKey: ["sandbox", room.id], queryFn: () => api<SandboxStatus>(`/api/rooms/${room.id}/sandbox`), enabled: visible && needs > 0 });
  const size = sandbox.data?.size;
  const memory = size ? (size.choice === "large" && size.large ? size.large : size.usual).memoryMb : null;
  const small = memory !== null && memory < needs;
  // Flutter shows an app's web version in less than it takes to build one for a phone.
  const runs = !flutter || (memory ?? 0) >= ANDROID_MEMORY_MB;
  const least = runs ? needs : ANDROID_MEMORY_MB;
  const tooSmall = small && (
    <Banner kind="warning" title={runs ? `This room is too small to build ${flutter ? "a phone" : "an Android"} app` : "This room is too small for a Flutter app"} className="mt-2">
      It has {memory} MB of memory, and {runs ? "a build" : "running one"} needs {Math.ceil(least / 500) / 2} GB.{flutter && runs && " The app's web version runs in this one."}{" "}
      {!size?.large || size.large.memoryMb < least
        ? "Whoever runs this server sets how much rooms get."
        : can("room.manage")
          ? "Pick Large under Sandbox size, in the Ports tab."
          : "The room's owner can pick a larger size in the Ports tab."}
    </Banner>
  );
  // A Flutter project has an Android side once Flutter has made its folder.
  if (!android) return tooSmall || null;
  if (!status.data) return null;
  const { accepted, parts, apps } = status.data;
  const built = <AndroidApps apps={apps} />;
  if (accepted && untilAccepted && !small) return built;
  const owner = can("sandbox.network");
  return (
    <>
      {built}
      <section aria-label="Android SDK">
        <h3 className="mt-5 mb-2 text-xs font-medium text-muted-foreground">Android SDK</h3>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border px-3 py-2 text-sm">
          <span aria-hidden className={cn("size-2 shrink-0 rounded-full", accepted ? "bg-success" : "bg-muted-foreground/40")} />
          <div className="min-w-0 flex-1">
            <p>
              {accepted
                ? "Its licence is accepted. A build downloads the parts the project asks for."
                : "This room's Android project needs Google's Android SDK, and somebody has to accept its licence before it's downloaded."}
            </p>
            {(accepted === null || parts.length > 0) && (
              <p className="text-xs text-muted-foreground">
                {accepted === null ? "The sandbox is asleep. Whether it's been accepted shows once it runs." : `Downloaded: ${parts.join(", ")}`}
              </p>
            )}
          </div>
          {!owner ? (
            !accepted && <span className="text-xs text-muted-foreground">The room&apos;s owner can accept it.</span>
          ) : !room.policy.internet ? (
            !accepted && <span className="text-xs text-muted-foreground">The room&apos;s organisation doesn&apos;t allow downloads.</span>
          ) : (
            <Button size="xs" variant={accepted ? "ghost" : "outline"} onClick={() => setReading(true)}>
              <FileText /> Read the licence
            </Button>
          )}
        </div>
        {tooSmall}
        {reading && <LicenceDialog accepted={accepted === true} onClose={() => setReading(false)} />}
      </section>
    </>
  );
}

function LicenceDialog({ accepted, onClose }: { accepted: boolean; onClose: () => void }) {
  const { room } = useRoom();
  const queryClient = useQueryClient();
  // The licence comes from Google by way of the room's package proxy, which is only there while installs are on (the Ports panel's query, shared).
  const sandbox = useQuery({ queryKey: ["sandbox", room.id], queryFn: () => api<SandboxStatus>(`/api/rooms/${room.id}/sandbox`) });
  const installs = Boolean(sandbox.data?.installs);
  const licence = useQuery({
    queryKey: ["android-licence", room.id],
    queryFn: () => api<AndroidLicence>(`/api/rooms/${room.id}/sandbox/android/licence`),
    enabled: installs,
    retry: false,
    staleTime: 60_000,
  });
  const allow = useMutation({
    mutationFn: () => api(`/api/rooms/${room.id}/sandbox/installs`, { method: "PUT" }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["sandbox", room.id] }),
  });
  const accept = useMutation({
    mutationFn: (hash: string) => api<AndroidStatus>(`/api/rooms/${room.id}/sandbox/android/licence`, { method: "PUT", json: { hash } }),
    onSuccess: (status) => {
      queryClient.setQueryData(["android", room.id], status);
      toast.success("Licence accepted. The next build downloads what it needs.");
      onClose();
    },
    // Google may have changed it since: what's shown next is what would be accepted.
    onError: () => void licence.refetch(),
  });
  const problem = accept.error ?? allow.error ?? (installs ? licence.error : null);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-h-[85dvh] flex-col gap-3 p-5 sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>The Android SDK&apos;s licence</DialogTitle>
          <DialogDescription>
            It&apos;s an agreement between Google and whoever accepts it. Accept it only if you may do that for yourself or your organisation. It counts for this room, and your
            name and the time go in the audit log.
          </DialogDescription>
        </DialogHeader>
        {problem && (
          <Banner kind="warning" role="alert">
            {problem instanceof ApiError ? problem.detail : "That didn't work. Try again."}
          </Banner>
        )}
        {licence.data ? (
          // A region of its own, so the keyboard can scroll it.
          <div role="region" aria-label="Licence text" tabIndex={0} className="min-h-0 flex-1 overflow-y-auto rounded-md border bg-muted/40 p-3 text-xs leading-relaxed [overflow-wrap:anywhere] whitespace-pre-wrap">
            {licence.data.text}
          </div>
        ) : sandbox.data && !installs ? (
          <div className="flex flex-wrap items-center gap-3 rounded-md border px-3 py-2.5 text-sm">
            <p className="min-w-0 flex-1">The licence comes from Google, so package installs have to be on. The room reaches package registries then, and nothing else.</p>
            <Button size="sm" disabled={allow.isPending} onClick={() => allow.mutate()}>
              {allow.isPending ? <Loader2 className="animate-spin" /> : <Download />} Allow for an hour
            </Button>
          </div>
        ) : (
          !licence.error && (
            <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 aria-hidden className="size-4 animate-spin" /> Getting it from Google
            </p>
          )
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {accepted ? "Close" : "Cancel"}
          </Button>
          {licence.error && installs && (
            <Button variant="outline" disabled={licence.isFetching} onClick={() => void licence.refetch()}>
              Try again
            </Button>
          )}
          {!accepted && (
            <Button disabled={!licence.data || licence.isFetching || accept.isPending} onClick={() => licence.data && accept.mutate(licence.data.hash)}>
              {accept.isPending ? <Loader2 className="animate-spin" /> : <Check />} I accept the licence
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
