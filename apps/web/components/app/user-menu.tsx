"use client";

import { LogOut, Monitor, Moon, Settings, SmilePlus, Sun } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import { useState } from "react";

import { PresenceAvatar } from "@/components/presence/presence";
import { StatusDialog } from "@/components/status/status-dialog";
import { StatusLine } from "@/components/status/status-mark";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { authClient } from "@/lib/auth-client";
import type { Me } from "@/lib/me";

export function UserMenu({ me }: { me: Me }) {
  const router = useRouter();
  const { theme, setTheme } = useTheme();
  const session = authClient.useSession();
  const [choosing, setChoosing] = useState(false);

  async function signOut() {
    await authClient.signOut();
    router.replace("/sign-in");
    router.refresh();
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger className="flex w-full items-center gap-2.5 rounded-md p-1.5 text-left hover:bg-accent">
          <PresenceAvatar name={me.user.name} image={me.user.image} personId={me.user.id} slot={1} size={28} />
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium">{me.user.name}</span>
            <span className="block truncate text-xs text-muted-foreground">{me.user.email}</span>
          </span>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="start" className="w-(--radix-dropdown-menu-trigger-width) min-w-56">
          <DropdownMenuLabel className="truncate text-xs font-normal text-muted-foreground">{me.user.email}</DropdownMenuLabel>
          <StatusLine personId={me.user.id} className="px-2 pb-1.5" />
          <DropdownMenuItem onSelect={() => setChoosing(true)}>
            <SmilePlus className="size-4" /> Set your status
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => router.push("/settings" as never)}>
            <Settings className="size-4" /> Settings
          </DropdownMenuItem>
          {session.data?.user.role?.split(",").includes("admin") && <DropdownMenuItem onSelect={() => router.push("/admin" as never)}><Settings className="size-4" /> Instance admin</DropdownMenuItem>}
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <Sun className="size-4" /> Theme
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <DropdownMenuRadioGroup value={theme ?? "system"} onValueChange={setTheme}>
                <DropdownMenuRadioItem value="light">
                  <Sun className="size-4" /> Light
                </DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="dark">
                  <Moon className="size-4" /> Dark
                </DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="system">
                  <Monitor className="size-4" /> System
                </DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={signOut}>
            <LogOut className="size-4" /> Sign out
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <StatusDialog meId={me.user.id} open={choosing} onOpenChange={setChoosing} />
    </>
  );
}
