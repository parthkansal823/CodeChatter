"use client";

import { isPlain, messageLength, quietNow, STATUS_KINDS, STATUS_LABEL, STATUS_MESSAGE_MAX, statusNow, type StatusInput, type StatusKind } from "@codechatter/contracts";
import { useId, useState, type FormEvent } from "react";
import { toast } from "sonner";

import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ApiError } from "@/lib/api";
import { cn } from "@/lib/utils";

import { endOf, fieldTime, STATUS_END_LABEL, STATUS_ENDS, untilText, type StatusEnd } from "./ends";
import { QuietHoursForm } from "./quiet-hours-form";
import { timesText } from "./quiet-hours-words";
import { StatusMark } from "./status-mark";
import { useQuietHours, useSetStatus, useStatuses } from "./use-status";

const HINT: Record<StatusKind, string> = {
  available: "Away shows by itself after 15 minutes without a key or the pointer.",
  busy: "Here, but slow to answer.",
  away: "Not here for now.",
  dnd: "No pop-ups, and no email about what you've missed until it ends. Your inbox still fills.",
};

/** Choose your status: what it is, a few words, and when it ends. Everyone you share a room with sees it. And the times of the week when it's Do not disturb by itself. */
export function StatusDialog({ meId, open, onOpenChange }: { meId: string; open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md">
        <Views meId={meId} onDone={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

/** Inside the dialog, so it opens on the status each time. */
function Views({ meId, onDone }: { meId: string; onDone: () => void }) {
  const [scheduling, setScheduling] = useState(false);
  const kept = useStatuses()?.[meId];
  const schedule = useQuietHours();
  // Here and not in the form: what's saved can start the form afresh, and one that's gone wouldn't close the dialog.
  const save = useSetStatus(meId);
  if (scheduling && schedule.data) {
    return (
      <>
        <DialogHeader>
          <DialogTitle>Do not disturb on a schedule</DialogTitle>
          <DialogDescription>At these times nothing pops up, and the email about what you&apos;ve missed waits. A status you choose meanwhile holds until they&apos;re over.</DialogDescription>
        </DialogHeader>
        <QuietHoursForm kept={schedule.data.hours} onDone={() => setScheduling(false)} />
      </>
    );
  }
  const times = schedule.data?.hours?.times ?? [];
  return (
    <>
      <DialogHeader>
        <DialogTitle>Your status</DialogTitle>
        <DialogDescription>Everyone you share a room with sees it beside your name.</DialogDescription>
      </DialogHeader>
      {/* A quiet time that begins, or a schedule just saved, is another status to start from. */}
      <StatusForm key={(kept && quietNow(kept)?.until) ?? ""} meId={meId} save={save} onDone={onDone} />
      <div className="flex items-start justify-between gap-3 border-t pt-4">
        <div className="min-w-0 text-xs text-muted-foreground">
          <p className="text-sm text-foreground">Do not disturb on a schedule</p>
          {schedule.isError ? <p>Couldn&apos;t load it. Close this and try again.</p> : times.length ? times.map((each, index) => <p key={index}>{timesText(each)}</p>) : <p>{schedule.data ? "Off. Set the times you'd rather not hear from anyone." : "Loading…"}</p>}
        </div>
        <Button type="button" size="sm" variant="outline" disabled={!schedule.data} onClick={() => setScheduling(true)}>{times.length ? "Change" : "Set times"}</Button>
      </div>
    </>
  );
}

function StatusForm({ meId, save, onDone }: { meId: string; save: ReturnType<typeof useSetStatus>; onDone: () => void }) {
  const id = useId();
  const kept = useStatuses()?.[meId];
  // What was chosen, not what shows: someone who's been idle finds Available here, not Away.
  const now = statusNow(kept && { ...kept, idle: false });
  const quiet = kept && quietNow(kept);
  const [kind, setKind] = useState(now.kind);
  const [message, setMessage] = useState(now.message);
  const [end, setEnd] = useState<StatusEnd | "keep">(now.until ? "keep" : "none");
  const [at, setAt] = useState(() => fieldTime(new Date(Date.now() + 2 * 3600_000)));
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
      {quiet && <Banner role="status" className="text-xs">It&apos;s one of the times in your schedule, {untilText(quiet.until)}. To hear from people before then, choose another status or clear this one.</Banner>}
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
