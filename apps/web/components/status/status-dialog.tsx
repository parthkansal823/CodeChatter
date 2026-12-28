"use client";

import { isPlain, messageLength, STATUS_KINDS, STATUS_LABEL, STATUS_MESSAGE_MAX, statusNow, type StatusInput, type StatusKind } from "@codechatter/contracts";
import { useId, useState, type FormEvent } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ApiError } from "@/lib/api";
import { cn } from "@/lib/utils";

import { endOf, fieldTime, STATUS_END_LABEL, STATUS_ENDS, untilText, type StatusEnd } from "./ends";
import { StatusMark } from "./status-mark";
import { useSetStatus, useStatuses } from "./use-status";

const HINT: Record<StatusKind, string> = {
  available: "Away shows by itself after 15 minutes without a key or the pointer.",
  busy: "Here, but slow to answer.",
  away: "Not here for now.",
  dnd: "No pop-ups, and no email about what you've missed until it ends. Your inbox still fills.",
};

/** Choose your status: what it is, a few words, and when it ends. Everyone you share a room with sees it. */
export function StatusDialog({ meId, open, onOpenChange }: { meId: string; open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Your status</DialogTitle>
          <DialogDescription>Everyone you share a room with sees it beside your name.</DialogDescription>
        </DialogHeader>
        <StatusForm meId={meId} onDone={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function StatusForm({ meId, onDone }: { meId: string; onDone: () => void }) {
  const id = useId();
  const kept = useStatuses()?.[meId];
  // What was chosen, not what shows: someone who's been idle finds Available here, not Away.
  const now = statusNow(kept && { ...kept, idle: false });
  const [kind, setKind] = useState(now.kind);
  const [message, setMessage] = useState(now.message);
  const [end, setEnd] = useState<StatusEnd | "keep">(now.until ? "keep" : "none");
  const [at, setAt] = useState(() => fieldTime(new Date(Date.now() + 2 * 3600_000)));
  const save = useSetStatus(meId);
  const length = messageLength(message);

  const send = (status: StatusInput) =>
    save.mutate(status, {
      onSuccess: onDone,
      onError: (error) => toast.error(error instanceof ApiError ? (error.errors?.[0]?.message ?? error.detail) : "Your status wasn't saved. Check your connection and try again."),
    });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const plain = isPlain({ kind, message: message.trim(), until: null });
    const until = plain ? null : end === "keep" ? now.until : (endOf(end, new Date(), at)?.toISOString() ?? null);
    if (end === "at" && !plain && !until) {
      toast.error("Choose a time that's still to come.");
      return;
    }
    send({ kind, message, until });
  };

  return (
    <form method="post" onSubmit={submit} className="grid gap-4">
      <RadioGroup aria-label="Status" value={kind} onValueChange={(value) => setKind(value as StatusKind)} className="grid grid-cols-2 gap-2">
        {STATUS_KINDS.map((each) => (
          <Label
            key={each}
            htmlFor={`${id}-${each}`}
            className={cn("flex min-h-9 cursor-pointer items-center gap-2 rounded-md border px-2.5 text-sm font-normal hover:bg-accent max-sm:min-h-10", kind === each && "border-foreground/40 bg-selected")}
          >
            <RadioGroupItem id={`${id}-${each}`} value={each} />
            <StatusMark kind={each} />
            {STATUS_LABEL[each]}
          </Label>
        ))}
      </RadioGroup>
      <p className="-mt-1 min-h-8 text-xs text-muted-foreground">{HINT[kind]}</p>
      <div className="grid gap-1.5">
        <div className="flex items-baseline justify-between gap-2">
          <Label htmlFor={`${id}-message`}>Message (optional)</Label>
          <span className={cn("text-xs text-muted-foreground tabular-nums", length > STATUS_MESSAGE_MAX && "text-destructive")}>{length}/{STATUS_MESSAGE_MAX}</span>
        </div>
        <Input id={`${id}-message`} value={message} onChange={(event) => setMessage(event.target.value)} placeholder="In a review" autoComplete="off" aria-invalid={length > STATUS_MESSAGE_MAX} />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-end`}>For how long</Label>
        <Select value={end} onValueChange={(value) => setEnd(value as StatusEnd | "keep")}>
          <SelectTrigger id={`${id}-end`} className="w-full"><SelectValue /></SelectTrigger>
          <SelectContent>
            {now.until && <SelectItem value="keep">As it is, {untilText(now.until)}</SelectItem>}
            {STATUS_ENDS.map((each) => <SelectItem key={each} value={each}>{STATUS_END_LABEL[each]}</SelectItem>)}
          </SelectContent>
        </Select>
        {end === "at" && <Input type="datetime-local" aria-label="Ends at" value={at} onChange={(event) => setAt(event.target.value)} />}
      </div>
      <DialogFooter>
        {!isPlain(now) && <Button type="button" variant="outline" disabled={save.isPending} onClick={() => send({ kind: "available" })}>Clear status</Button>}
        <Button type="submit" variant="brand" disabled={save.isPending || length > STATUS_MESSAGE_MAX}>{save.isPending ? "Saving…" : "Save"}</Button>
      </DialogFooter>
    </form>
  );
}
