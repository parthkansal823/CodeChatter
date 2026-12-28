"use client";

import { ROOM_CONFIG_PATH, type DevServerStatus, type SandboxStatus } from "@codechatter/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, ExternalLink, Loader2, Play, Rocket, RotateCcw, Settings2, Square } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { AndroidSdk } from "@/components/room/android-sdk";
import { openPreview } from "@/components/room/open-preview";
import { useRoom } from "@/components/room/room-context";
import { DevSetup } from "@/components/room/setup/dev-setup";
import { TerminalView } from "@/components/room/terminal-view";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { api, ApiError } from "@/lib/api";
import { cn } from "@/lib/utils";

/**
 * The room's dev server (roadmap §14 C): what `.codechatter/room.json` says to
 * install and run, in one terminal everyone in the room shares. People with
 * terminal rights start, restart and stop it; once its port listens, its
 * preview opens on its own origin.
 */
export function DevServerPanel({ visible }: { visible: boolean }) {
  const { room, can } = useRoom();
  const queryClient = useQueryClient();
  const key = ["dev", room.id];
  const status = useQuery({
    queryKey: key,
    queryFn: () => api<DevServerStatus>(`/api/rooms/${room.id}/dev`),
    refetchInterval: visible ? 2000 : false,
    staleTime: 0,
  });
  // Whether package installs are on (the Ports panel's query, shared).
  const sandbox = useQuery({
    queryKey: ["sandbox", room.id],
    queryFn: () => api<SandboxStatus>(`/api/rooms/${room.id}/sandbox`),
    refetchInterval: visible ? 5000 : false,
    enabled: visible,
  });
  // A new terminal after each start: the session it showed is gone.
  const [starts, setStarts] = useState(0);
  const [editing, setEditing] = useState(false);
  const change = useMutation({
    mutationFn: async (action: "start" | "stop" | "install") => {
      // One click for the owner: allow installs for the hour, then start.
      if (action === "install") await api(`/api/rooms/${room.id}/sandbox/installs`, { method: "PUT" });
      return api<DevServerStatus>(`/api/rooms/${room.id}/dev`, {
        method: action === "stop" ? "DELETE" : "POST",
      });
    },
    onSuccess: (next, action) => {
      queryClient.setQueryData(key, next);
      if (action !== "stop") setStarts((n) => n + 1);
      if (action === "install") void queryClient.invalidateQueries({ queryKey: ["sandbox", room.id] });
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.detail : "Couldn't change the dev server."),
  });

  const data = status.data;
  const config = data?.config ?? null;
  const settings = config && !("error" in config) ? config : null;
  const manage = can("terminal.open");
  // The first start installs packages, which needs installs on; the owner can switch them on with it.
  const installFirst = Boolean(
    !data?.running && (settings?.install || settings?.tools?.length) && data?.needsInstall !== false && !sandbox.data?.installs,
  );
  const canAllow = can("sandbox.network") && room.policy.internet;
  const state = !data?.running
    ? "Stopped"
    : data.port
      ? `Running on port ${data.port}`
      : settings?.port
        ? `Running, not listening on port ${settings.port} yet`
        : "Running";
  // Anyone who may change the room's files and start things says how; for others, the text below does.
  const canSetUp = manage && can("files.edit");
  const settingUp = canSetUp && !data?.running && Boolean(data) && !(config && "error" in config) && (editing || !settings?.dev);
  const saved = (start: boolean) => {
    setEditing(false);
    void queryClient.invalidateQueries({ queryKey: key });
    if (start) change.mutate(canAllow && !sandbox.data?.installs ? "install" : "start");
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b px-3 py-1.5 text-xs">
        <span
          aria-hidden
          className={cn(
            "size-2 shrink-0 rounded-full",
            data?.listening
              ? "bg-success"
              : data?.running
                ? "animate-pulse bg-warning"
                : "bg-muted-foreground/40",
          )}
        />
        <span className="font-medium">{status.isPending ? "Checking" : state}</span>
        {settings?.dev && <code className="truncate font-mono text-muted-foreground">{settings.dev}</code>}
        <div className="ml-auto flex items-center gap-1">
          {data?.port && (
            <Button size="xs" variant="outline" onClick={() => void openPreview(room.id, data.port!)}>
              <ExternalLink /> Open preview
            </Button>
          )}
          {canSetUp && settings?.dev && !data?.running && !editing && (
            <Button size="xs" variant="ghost" onClick={() => setEditing(true)}>
              <Settings2 /> Change how it starts
            </Button>
          )}
          {manage && settings?.dev && !editing && installFirst && canAllow && (
            <Button size="xs" disabled={change.isPending} onClick={() => change.mutate("install")}>
              {change.isPending && change.variables === "install" ? (
                <Loader2 className="animate-spin" />
              ) : (
                <Download />
              )}
              Allow installs and start
            </Button>
          )}
          {manage && settings?.dev && !editing && (
            <Button
              size="xs"
              variant={installFirst && canAllow ? "outline" : "default"}
              disabled={change.isPending}
              onClick={() => change.mutate("start")}
            >
              {change.isPending && change.variables === "start" ? (
                <Loader2 className="animate-spin" />
              ) : data?.running ? (
                <RotateCcw />
              ) : (
                <Play />
              )}
              {data?.running ? "Restart" : "Start"}
            </Button>
          )}
          {manage && data?.running && (
            <Button
              size="xs"
              variant="outline"
              disabled={change.isPending}
              onClick={() => change.mutate("stop")}
            >
              <Square /> Stop
            </Button>
          )}
        </div>
      </div>
      {manage && installFirst && !canAllow && !editing && (
        <p className="shrink-0 border-b px-3 py-2 text-xs text-muted-foreground">
          {room.policy.internet
            ? "The first start installs packages, which needs the room's owner to allow package installs (Ports tab)."
            : "The first start installs packages, and the room's organisation doesn't allow package installs. What needs none still starts."}
        </p>
      )}
      {config && "error" in config && (
        <p className="shrink-0 border-b px-3 py-2 text-xs text-destructive">{config.error}</p>
      )}
      {!editing && (
        <div className="shrink-0 px-3 not-empty:pb-3">
          <AndroidSdk visible={visible} untilAccepted />
        </div>
      )}
      <div className="relative min-h-0 flex-1">
        {/* Only while it runs: opening the shared session would otherwise start an empty one.
            And only for people with terminal rights: it's a shell, and the API lets no one else in. */}
        {settingUp ? (
          <div className="h-full overflow-y-auto">
            <DevSetup onSaved={saved} onCancel={settings?.dev ? () => setEditing(false) : undefined} />
          </div>
        ) : data?.running && manage ? (
          <TerminalView key={starts} shared="dev" />
        ) : data?.running ? (
          <EmptyState size="panel" as="p" icon={Rocket} tone="green" title="The dev server is running">
            Its terminal is for people with terminal rights in this room.
          </EmptyState>
        ) : (
          <div className="h-full overflow-y-auto">
            {settings?.dev ? (
              <EmptyState size="panel" className="max-w-lg" as="p" icon={Rocket} tone="blue" title="The dev server is off">
                <p>
                  Start runs this room&apos;s app, as <code className="font-mono">{ROOM_CONFIG_PATH}</code>{" "}
                  says:
                  {settings.install && (
                    <>
                      {" "}
                      <code className="font-mono text-foreground">{settings.install}</code> the first time,
                      then
                    </>
                  )}{" "}
                  <code className="font-mono text-foreground">{settings.dev}</code>
                  {settings.databases?.length
                    ? `, with ${settings.databases.join(" and ")} started first`
                    : ""}
                  .
                </p>
                <p>
                  Its output shows here, the same for everyone in the room.
                  {manage ? "" : " People with terminal rights can start it."}
                </p>
              </EmptyState>
            ) : !data || (config && "error" in config) ? null : (
              <EmptyState size="panel" as="p" icon={Rocket} title="No dev server yet">
                Nobody has said how this room&apos;s app starts. An editor can, here.
              </EmptyState>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
