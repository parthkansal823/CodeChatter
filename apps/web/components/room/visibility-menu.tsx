"use client";

import { Check, Globe2, Lock } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import { useRoom } from "@/components/room/room-context";
import { GoPublicDialog } from "@/components/room/secrets/go-public-dialog";
import { secretsInRoom, type FileSecrets } from "@/components/room/secrets/room-secrets";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { api, ApiError } from "@/lib/api";

const CHOICES = [
  { value: "private", icon: Lock, label: "Private", hint: "Only people in the room can open it." },
  { value: "public", icon: Globe2, label: "Public", hint: "Anyone signed in can look (read-only) and fork it; it's listed in Explore." },
] as const;

/**
 * Who can see the room, beside its code in the title bar: the lock or the globe. People
 * who manage the room can switch it; for everyone else it only says which it is. Going
 * public with keys in the room's files asks first.
 */
export function VisibilityMenu() {
  const { room, doc, synced, can } = useRoom();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [secrets, setSecrets] = useState<FileSecrets[] | null>(null);
  const current = CHOICES.find((choice) => choice.value === room.visibility) ?? CHOICES[0];
  const Icon = current.icon;
  const cantBePublic = room.kind === "interview" ? "An interview's room stays private." : !room.policy.publicRooms ? "The room's organisation doesn't allow public rooms." : null;

  if (!can("room.manage")) return <Icon aria-label={`${current.label} room`} className="size-3.5 text-muted-foreground" />;

  function choose(visibility: "private" | "public") {
    if (visibility === room.visibility) return;
    if (visibility === "public" && !synced) return void toast.error("The room's files are still loading, so they can't be checked for keys yet. Try again in a moment.");
    const found = visibility === "public" ? secretsInRoom(doc) : [];
    if (found.length) setSecrets(found);
    else void change(visibility);
  }

  async function change(visibility: "private" | "public") {
    setSecrets(null);
    setBusy(true);
    try {
      await api(`/api/rooms/${room.id}`, { method: "PATCH", json: { visibility } });
      toast.success(visibility === "public" ? "The room is public: anyone signed in can look and fork it." : "The room is private again.");
      router.refresh();
    } catch (error) {
      toast.error(error instanceof ApiError ? error.detail : "Couldn't change who can see the room.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <GoPublicDialog secrets={secrets} onClose={() => setSecrets(null)} onGoAhead={() => void change("public")} />
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={`${current.label} room: change who can see it`}
          disabled={busy}
          className="hidden size-6 shrink-0 place-items-center rounded-sm text-muted-foreground hover:bg-accent hover:text-foreground sm:grid"
        >
          <Icon className="size-3.5" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-72">
          <DropdownMenuLabel className="text-xs">Who can see this room</DropdownMenuLabel>
          {CHOICES.map((choice) => (
            <DropdownMenuItem key={choice.value} disabled={choice.value === "public" && cantBePublic !== null} onSelect={() => choose(choice.value)} className="items-start gap-2">
              <choice.icon className="mt-0.5 size-3.5" />
              <span className="grid flex-1 gap-0.5">
                <span className="text-xs font-medium">{choice.label}</span>
                <span className="text-xs text-muted-foreground">{(choice.value === "public" && cantBePublic) || choice.hint}</span>
              </span>
              {choice.value === room.visibility && <Check className="mt-0.5 size-3.5" />}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}
