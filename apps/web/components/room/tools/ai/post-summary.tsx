/** "Post to chat" under a finished room summary: a preview to edit first, then it's sent as your own message, once. */
"use client";

import { MAX_MESSAGE_LENGTH } from "@codechatter/contracts";
import { randomId } from "@codechatter/workspace-model";
import { useQueryClient } from "@tanstack/react-query";
import { Check, MessageSquareShare } from "lucide-react";
import { useId, useRef, useState } from "react";

import { useRoom } from "@/components/room/room-context";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { getSocket } from "@/lib/socket";

import { summaryMessage } from "./summary-to-chat";

export function PostSummary({ summary, period, posted, onPosted }: { summary: string; period?: string | undefined; posted: boolean; onPosted: () => void }) {
  const { room, me, can } = useRoom();
  const queryClient = useQueryClient();
  const id = useId();
  const [draft, setDraft] = useState<{ body: string; cut: boolean } | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The same id on every try: if a post arrived but its answer didn't, posting again doesn't make a second message.
  const clientId = useRef("");

  if (!can("room.chat")) return null;
  if (posted) {
    return (
      <p role="status" className="mt-2 flex items-center gap-1 text-xs text-muted-foreground">
        <Check aria-hidden className="size-3.5" /> Posted to the chat
      </p>
    );
  }

  const length = draft?.body.trim().length ?? 0;
  const post = async () => {
    if (!draft || sending) return;
    setSending(true);
    setError(null);
    try {
      const result = await getSocket().timeout(8000).emitWithAck("chat:send", { roomId: room.id, body: draft.body.trim(), clientId: clientId.current });
      if (!result.ok) return setError(result.error);
      // Everyone else hears of it from the server; your own chat reads it again.
      void queryClient.invalidateQueries({ queryKey: ["messages", room.id] });
      setDraft(null);
      onPosted();
    } catch {
      setError("Couldn't reach the server. Try again.");
    } finally {
      setSending(false);
    }
  };

  return (
    <>
      <Button
        size="xs"
        variant="outline"
        className="mt-2"
        onClick={() => {
          clientId.current = randomId();
          setError(null);
          setDraft(summaryMessage(summary, { period, name: me.user.name }));
        }}
      >
        <MessageSquareShare /> Post to chat
      </Button>
      <Dialog open={draft !== null} onOpenChange={(open) => !open && !sending && setDraft(null)}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Post the summary to the chat</DialogTitle>
            <DialogDescription>Everyone in the room sees it, from you. Change anything you like first.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-1.5">
            <label htmlFor={id} className="text-xs font-medium">
              Message
            </label>
            <Textarea
              id={id}
              className="max-h-[50vh] min-h-48"
              value={draft?.body ?? ""}
              disabled={sending}
              aria-invalid={length > MAX_MESSAGE_LENGTH}
              aria-describedby={`${id}-length`}
              onChange={(event) => setDraft((current) => current && { ...current, body: event.target.value })}
            />
            <p id={`${id}-length`} className="flex justify-between gap-4 text-xs text-muted-foreground">
              <span>{draft?.cut ? "The summary was longer than a message can be, so its end was cut." : ""}</span>
              <span className={length > MAX_MESSAGE_LENGTH ? "text-destructive tabular-nums" : "tabular-nums"}>
                {length.toLocaleString()} / {MAX_MESSAGE_LENGTH.toLocaleString()}
              </span>
            </p>
            {error && (
              <p role="alert" className="text-xs text-destructive">
                {error}
              </p>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" disabled={sending} onClick={() => setDraft(null)}>
              Cancel
            </Button>
            <Button disabled={sending || length === 0 || length > MAX_MESSAGE_LENGTH} onClick={() => void post()}>
              {sending ? "Posting…" : "Post"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
