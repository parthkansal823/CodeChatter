"use client";

import { PACKAGE_REGISTRIES, SANDBOX_IMAGES, SANDBOX_SIZES, type SandboxImage, type SandboxSize, type SandboxStatus, type SizeLimits } from "@codechatter/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, ExternalLink, Loader2, RotateCcw } from "lucide-react";
import { toast } from "sonner";

import { AndroidSdk } from "@/components/room/android-sdk";
import { openPreview } from "@/components/room/open-preview";
import { useRoom } from "@/components/room/room-context";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { api, ApiError } from "@/lib/api";
import { cn } from "@/lib/utils";

type Status = SandboxStatus & { previews: boolean };

/** Well-known dev-server ports, named so the list reads at a glance. */
const KNOWN: Record<number, string> = {
  3000: "Node / Next.js",
  4200: "Angular",
  5000: "Flask",
  5173: "Vite",
  8000: "Django / FastAPI",
  8080: "HTTP server",
  8888: "Jupyter",
};

/**
 * The room's sandbox at a glance: live CPU, memory, processes and disk, package
 * installs, the Android SDK for a room with an Android project, its image and its size (where the server offers a choice), the ports
 * servers listen on (each opens as a live preview on its own origin), and
 * Restart for a sandbox that's stuck.
 */
export function PortsPanel({ visible }: { visible: boolean }) {
  const { room, can } = useRoom();
  const status = useQuery({
    queryKey: ["sandbox", room.id],
    queryFn: () => api<Status>(`/api/rooms/${room.id}/sandbox`),
    refetchInterval: visible ? 2000 : false,
    enabled: visible,
  });
  const restart = useMutation({
    mutationFn: () => api(`/api/rooms/${room.id}/sandbox/restart`, { method: "POST" }),
    onSuccess: () => toast.success("Sandbox restarted"),
    onError: (e) => toast.error(e instanceof ApiError ? e.detail : "Couldn't restart the sandbox."),
  });

  const data = status.data;
  return (
    <div className="h-full overflow-y-auto p-3 text-sm">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <Meter label="CPU" value={data?.cpuPercent ?? null} max={100} unit="%" />
        <Meter
          label="Memory"
          value={data?.memory?.usedMb ?? null}
          max={data?.memory?.limitMb ?? 0}
          unit=" MB"
        />
        <Meter
          label="Processes"
          value={data?.processes?.current ?? null}
          max={data?.processes?.limit ?? 0}
          unit=""
        />
        {data?.disk && (
          <Meter
            label="Disk"
            value={data.disk.usedMb === null ? null : gigabytes(data.disk.usedMb)}
            max={gigabytes(data.disk.limitMb)}
            unit=" GB"
          />
        )}
        {can("terminal.open") && (
          <Button
            size="xs"
            variant="outline"
            className="ml-auto"
            disabled={restart.isPending || !data?.running}
            onClick={() => {
              if (
                window.confirm(
                  "Restart the sandbox? Running programs and terminals in this room stop. Files are kept.",
                )
              )
                restart.mutate();
            }}
          >
            {restart.isPending ? <Loader2 className="animate-spin" /> : <RotateCcw />} Restart sandbox
          </Button>
        )}
      </div>

      {data?.disk?.full && (
        <Banner kind="warning" title="This room is out of disk space" role="status" className="mt-3">
          {data.disk.full}
        </Banner>
      )}

      <Installs roomId={room.id} installs={data?.installs ?? null} canSwitch={can("sandbox.network")} allowed={room.policy.internet} />
      <AndroidSdk visible={visible} />
      {data?.image.offered && <ImageChoice roomId={room.id} choice={data.image.choice} canPick={can("room.manage")} />}
      {data?.size?.large && <SizeChoice roomId={room.id} choice={data.size.choice} sizes={{ usual: data.size.usual, large: data.size.large }} canPick={can("room.manage")} />}

      <h3 className="mt-5 mb-2 text-xs font-medium text-muted-foreground">Ports</h3>
      {!data?.running ? (
        <p className="text-muted-foreground">
          The sandbox starts when someone runs code or opens a terminal.
        </p>
      ) : data.ports.length === 0 ? (
        <p className="text-muted-foreground">
          No servers yet. Start one in a terminal (for example{" "}
          <code className="rounded-sm bg-muted px-1 font-mono text-xs">npm run dev</code> or{" "}
          <code className="rounded-sm bg-muted px-1 font-mono text-xs">python3 -m http.server 8000</code>) and
          its port appears here.
        </p>
      ) : (
        <ul className="divide-y rounded-md border">
          {data.ports.map((port) => (
            <li key={port} className="flex items-center gap-3 px-3 py-2">
              <span className="font-mono tabular-nums">{port}</span>
              <span className="text-xs text-muted-foreground">{KNOWN[port] ?? "Server"}</span>
              <Button
                size="xs"
                variant="ghost"
                className="ml-auto"
                disabled={!data.previews}
                onClick={() => void openPreview(room.id, port)}
              >
                <ExternalLink /> Open preview
              </Button>
            </li>
          ))}
        </ul>
      )}
      {data && !data.previews && data.ports.length > 0 && (
        <p className="mt-2 text-xs text-muted-foreground">
          Live previews are turned off on this server (PREVIEW_ORIGIN isn&apos;t set).
        </p>
      )}
    </div>
  );
}

/**
 * Package installs (ADR 0007): the sandbox has no internet, and the owner can
 * open package registries, and nothing else, for an hour. Everyone sees when
 * they're open and who opened them.
 */
function Installs({
  roomId,
  installs,
  canSwitch,
  allowed,
}: {
  roomId: string;
  installs: SandboxStatus["installs"];
  canSwitch: boolean;
  /** The room's organisation lets its rooms reach the internet (its policies). */
  allowed: boolean;
}) {
  const queryClient = useQueryClient();
  const change = useMutation({
    mutationFn: (allow: boolean) =>
      api(`/api/rooms/${roomId}/sandbox/installs`, { method: allow ? "PUT" : "DELETE" }),
    onSuccess: (_, allow) => {
      toast.success(allow ? "Package installs allowed for an hour" : "Package installs turned off");
      void queryClient.invalidateQueries({ queryKey: ["sandbox", roomId] });
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.detail : "Couldn't change package installs."),
  });
  const until =
    installs && new Date(installs.until).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

  return (
    <section aria-label="Package installs">
      <h3 className="mt-5 mb-2 text-xs font-medium text-muted-foreground">Package installs</h3>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border px-3 py-2">
        <span
          aria-hidden
          className={cn("size-2 shrink-0 rounded-full", installs ? "bg-brand" : "bg-muted-foreground/40")}
        />
        <div className="min-w-0 flex-1">
          <p>
            {installs
              ? `On until ${until}${installs.by ? `, allowed by ${installs.by}` : ""}. Terminals and Run reach package registries, and nothing else.`
              : "Off. The sandbox has no internet."}
          </p>
          <p className="text-xs text-muted-foreground">
            {PACKAGE_REGISTRIES.map((registry) => registry.name).join(", ")}
          </p>
        </div>
        {!allowed && !installs ? (
          <span className="text-xs text-muted-foreground">The room&apos;s organisation doesn&apos;t allow them.</span>
        ) : canSwitch ? (
          <Button
            size="xs"
            variant="outline"
            disabled={change.isPending}
            onClick={() => change.mutate(!installs)}
          >
            {change.isPending ? <Loader2 className="animate-spin" /> : !installs && <Download />}
            {installs ? "Turn off" : "Allow for an hour"}
          </Button>
        ) : (
          !installs && (
            <span className="text-xs text-muted-foreground">The room&apos;s owner can turn them on.</span>
          )
        )}
      </div>
    </section>
  );
}

const SIZES: Record<SandboxSize, string> = { usual: "Usual", large: "Large" };

function limitsOf({ memoryMb, cpus }: SizeLimits): string {
  const memory = memoryMb < 1024 ? `${memoryMb} MB` : `${Math.round((memoryMb / 1024) * 10) / 10} GB`;
  return `${memory} of memory and ${cpus} ${cpus === 1 ? "processor" : "processors"}`;
}

/** How large the room's sandbox is, when this server has a larger size: the owner picks, and the sandbox restarts into it, files kept. */
function SizeChoice({ roomId, choice, sizes, canPick }: { roomId: string; choice: SandboxSize; sizes: Record<SandboxSize, SizeLimits>; canPick: boolean }) {
  const queryClient = useQueryClient();
  const change = useMutation({
    mutationFn: (size: SandboxSize) => api(`/api/rooms/${roomId}/sandbox/size`, { method: "PUT", json: { size } }),
    onSuccess: (_, size) => {
      toast.success(`The sandbox restarted with ${limitsOf(sizes[size])}`);
      void queryClient.invalidateQueries({ queryKey: ["sandbox", roomId] });
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.detail : "Couldn't change the sandbox's size."),
  });
  return (
    <section aria-label="Sandbox size">
      <h3 className="mt-5 mb-2 text-xs font-medium text-muted-foreground">Sandbox size</h3>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border px-3 py-2">
        <div className="min-w-0 flex-1">
          <p>
            {SIZES[choice]}: {limitsOf(sizes[choice])}.
          </p>
          {canPick && (
            <p className="text-xs text-muted-foreground">
              Large is for heavy work, like building Android apps{choice === "large" ? "" : `: ${limitsOf(sizes.large)}`}. Switching restarts the sandbox; files are kept.
            </p>
          )}
        </div>
        {canPick && (
          <div role="group" aria-label="Pick the size" className="flex gap-1">
            {SANDBOX_SIZES.map((size) => (
              <Button
                key={size}
                size="xs"
                variant={choice === size ? "secondary" : "outline"}
                aria-pressed={choice === size}
                title={limitsOf(sizes[size])}
                disabled={change.isPending || choice === size}
                onClick={() => {
                  if (window.confirm(`Switch the sandbox to ${limitsOf(sizes[size])}? It restarts: running programs and terminals stop. Files are kept.`))
                    change.mutate(size);
                }}
              >
                {SIZES[size]}
              </Button>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

const IMAGES: Record<SandboxImage, { name: string; detail: string }> = {
  base: { name: "Base", detail: "Python, JavaScript, TypeScript, C, C++, Java and Bash" },
  full: { name: "Full", detail: "24 more languages, the Kubernetes playground, and Java's IntelliSense and debugger" },
};

/**
 * The room's sandbox image, when this server has both: the owner picks, and the sandbox
 * restarts into it, files kept. A room that hasn't picked runs the server's default.
 */
function ImageChoice({ roomId, choice, canPick }: { roomId: string; choice: SandboxImage | null; canPick: boolean }) {
  const queryClient = useQueryClient();
  const change = useMutation({
    mutationFn: (image: SandboxImage) => api(`/api/rooms/${roomId}/sandbox/image`, { method: "PUT", json: { image } }),
    onSuccess: (_, image) => {
      toast.success(`The sandbox restarted with the ${IMAGES[image].name.toLowerCase()} image`);
      void queryClient.invalidateQueries({ queryKey: ["sandbox", roomId] });
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.detail : "Couldn't change the sandbox image."),
  });
  return (
    <section aria-label="Sandbox image">
      <h3 className="mt-5 mb-2 text-xs font-medium text-muted-foreground">Sandbox image</h3>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border px-3 py-2">
        <div className="min-w-0 flex-1">
          <p>{choice ? `${IMAGES[choice].name}: ${IMAGES[choice].detail}.` : "The server's default."}</p>
          {canPick && (
            <p className="text-xs text-muted-foreground">Switching restarts the sandbox; files are kept.</p>
          )}
        </div>
        {canPick && (
          <div role="group" aria-label="Pick the image" className="flex gap-1">
            {SANDBOX_IMAGES.map((image) => (
              <Button
                key={image}
                size="xs"
                variant={choice === image ? "secondary" : "outline"}
                aria-pressed={choice === image}
                title={IMAGES[image].detail}
                disabled={change.isPending || choice === image}
                onClick={() => {
                  if (window.confirm(`Switch to the ${IMAGES[image].name.toLowerCase()} image? The sandbox restarts: running programs and terminals stop. Files are kept.`))
                    change.mutate(image);
                }}
              >
                {change.isPending && change.variables === image && <Loader2 className="animate-spin" />}
                {IMAGES[image].name}
              </Button>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

const gigabytes = (mb: number) => Math.round((mb / 1024) * 10) / 10;

function Meter({
  label,
  value,
  max,
  unit,
}: {
  label: string;
  value: number | null;
  max: number;
  unit: string;
}) {
  const ratio = value !== null && max > 0 ? Math.min(1, value / max) : 0;
  return (
    <div role="group" aria-label={label} className="min-w-36">
      <div className="flex items-baseline justify-between gap-3 text-xs">
        <span className="text-muted-foreground">{label}</span>
        <span className="font-mono tabular-nums">
          {value === null ? "—" : `${value}${unit}`}
          {value !== null && max > 0 && unit !== "%" && (
            <span className="text-muted-foreground">
              {" "}
              / {max}
              {unit}
            </span>
          )}
        </span>
      </div>
      <div className="mt-1 h-1 overflow-hidden rounded-full bg-muted">
        <div
          className={cn(
            "h-full rounded-full transition-[width]",
            ratio > 0.85 ? "bg-destructive" : "bg-foreground/70",
          )}
          style={{ width: `${ratio * 100}%` }}
        />
      </div>
    </div>
  );
}
