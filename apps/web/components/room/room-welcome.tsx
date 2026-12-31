/**
 * Getting started, for someone's first time in a room: a small card under the file list that opens a short list of what's where. Dismissing it, or reading it,
 * puts it away for every room, on every device they sign in on; "Show me around the room" in the command palette brings the list back. Interview rooms don't have it: they say
 * what to do in their own banner.
 */
"use client";

import { Compass, FileCode2, LayoutGrid, Play, Sparkles, UserPlus, X, type LucideIcon } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { IconTile, type Tone } from "@/components/ui/icon-tile";
import { Kbd } from "@/components/ui/kbd";
import { api } from "@/lib/api";

/** Where a browser kept it before accounts did. What's there is passed on to the account once. */
const OLD_KEY = "cc:room-welcome";

const putAwayHere = () => {
  try {
    return localStorage.getItem(OLD_KEY) !== null;
  } catch {
    return false;
  }
};

/** Put away in this page: going back to a room may show it as it was fetched before that. */
let done = false;

const putAway = async () => {
  done = true;
  try {
    await api("/api/me/room-welcome", { method: "PUT", json: { done: true } });
    localStorage.removeItem(OLD_KEY);
  } catch {
    // Offline, or storage is off: it's gone for this visit, then.
  }
};

/** Whether to show the card, and how to put it away for good. */
export function useRoomWelcome(doneBefore: boolean): [boolean, () => void] {
  const [show, setShow] = useState(() => !doneBefore && !done && !putAwayHere());
  useEffect(() => {
    if (!doneBefore && !done && putAwayHere()) void putAway();
  }, [doneBefore]);
  return [
    show,
    () => {
      setShow(false);
      if (!doneBefore && !done) void putAway();
    },
  ];
}

export function RoomWelcomeCard({ onLook, onDismiss }: { onLook: () => void; onDismiss: () => void }) {
  return (
    <section aria-label="Getting started" className="surface relative m-2 grid shrink-0 gap-2 p-3">
      <div className="flex items-center gap-2 pr-6">
        <IconTile icon={Compass} tone="blue" size="xs" />
        <p className="text-sm font-medium">New to rooms?</p>
      </div>
      <p className="text-xs text-muted-foreground">See what&apos;s where. It takes a minute.</p>
      <Button size="xs" variant="outline" className="justify-self-start max-sm:h-10" onClick={onLook}>
        Show me around
      </Button>
      <Button size="icon-xs" variant="ghost" aria-label="Dismiss getting started" title="Dismiss" onClick={onDismiss} className="absolute top-1.5 right-1.5">
        <X />
      </Button>
    </section>
  );
}

export function RoomWelcomeDialog({ open, onOpenChange, canRun, canEdit, hasAi, onAi }: { open: boolean; onOpenChange: (open: boolean) => void; canRun: boolean; canEdit: boolean; hasAi: boolean; onAi: () => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>What&apos;s where in a room</DialogTitle>
          <DialogDescription>A room is one project that everyone in it works on at the same time.</DialogDescription>
        </DialogHeader>
        <ul className="grid gap-4">
          <Step icon={FileCode2} tone="blue" title="The code">
            {canEdit ? "Pick a file on the left and type. It saves by itself, and everyone sees it as you go." : "Pick a file on the left to read it, and watch others work on it as they type."}
          </Step>
          {canRun && (
            <Step icon={Play} tone="amber" title="Run">
              The orange button runs the open file on our servers, so there&apos;s nothing to install. The output shows underneath. <Kbd className="max-sm:hidden">Ctrl Enter</Kbd>
            </Step>
          )}
          <Step icon={UserPlus} tone="rose" title="Share">
            Send the link from the top right, and choose whether people can edit, run or only look. You see their cursors, each in their own colour.
          </Step>
          {hasAi && (
            <Step
              icon={Sparkles}
              tone="violet"
              title="The AI"
              action={
                <Button size="xs" variant="outline" onClick={onAi}>
                  Ask it something
                </Button>
              }
            >
              It can read the room&apos;s files. Ask what the code does, or have it write some.
            </Step>
          )}
          <Step icon={LayoutGrid} tone="teal" title="Apps">
            Everything else is behind the grid of squares on the left: docs, a task board, databases, designs, automations. Pin the ones you use.
          </Step>
        </ul>
        <DialogFooter>
          <Button variant="brand" onClick={() => onOpenChange(false)}>
            Start working
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Step({ icon, tone, title, action, children }: { icon: LucideIcon; tone: Tone; title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <li className="flex items-start gap-3">
      <IconTile icon={icon} tone={tone} size="sm" />
      <div className="grid min-w-0 flex-1 justify-items-start gap-1">
        <p className="text-sm font-medium">{title}</p>
        <p className="text-sm text-pretty text-muted-foreground">{children}</p>
        {action}
      </div>
    </li>
  );
}
