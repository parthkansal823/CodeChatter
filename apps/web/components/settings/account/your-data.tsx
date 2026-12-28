/** Your data: everything kept about you as one file, and deleting your account, once you've seen what goes with it. */
"use client";

import type { AccountDeletionView, DeletionBlocker } from "@codechatter/contracts";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Download, Loader2 } from "lucide-react";
import Link from "next/link";
import { useId, useState } from "react";
import { toast } from "sonner";

import { PasswordInput } from "@/components/auth/password-input";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { api, ApiError } from "@/lib/api";

const said = (error: unknown, otherwise: string) => (error instanceof ApiError ? error.detail : otherwise);
const linked = "font-medium text-foreground underline underline-offset-4";

function Blocker({ blocker }: { blocker: DeletionBlocker }) {
  if (blocker.kind === "admin") return <li>You&apos;re an instance admin. Another admin has to take that away first.</li>;
  if (blocker.kind === "organisation")
    return (
      <li>
        <Link href="/settings/members" className={linked}>{blocker.name}</Link> has no other owner. Make someone else one, or delete it.
      </li>
    );
  return (
    <li>
      <Link href={`/rooms/${blocker.id}`} className={linked}>{blocker.name}</Link> has other people but no other owner. Hand it over, or delete it.
    </li>
  );
}

function Goes({ view }: { view: AccountDeletionView }) {
  const names = (rows: Array<{ name: string }>) => rows.slice(0, 8).map((row) => row.name).join(", ") + (rows.length > 8 ? ` and ${rows.length - 8} more` : "");
  return (
    <ul className="grid list-disc gap-1.5 pl-4 text-muted-foreground">
      <li>
        {view.rooms.length === 0 ? "No rooms are deleted: you share every one you're in." : <><span className="text-foreground">Deleted with their files and history:</span> {names(view.rooms)}</>}
      </li>
      {view.organisations.length > 0 && <li><span className="text-foreground">Organisations with only you in them:</span> {names(view.organisations)}</li>}
      {view.moves.map((move) => <li key={move.id}><span className="text-foreground">{move.name}</span> moves to {move.to}, who also owns it.</li>)}
      <li>Your messages and edits stay in rooms you share, without your name on the messages. Interviews you took stay with the organisation that ran them.</li>
    </ul>
  );
}

function DeleteDialog({ email, close }: { email: string; close: () => void }) {
  const id = useId();
  const [typed, setTyped] = useState("");
  const [password, setPassword] = useState("");
  const view = useQuery({ queryKey: ["account-deletion"], queryFn: () => api<AccountDeletionView>("/api/me/deletion"), staleTime: 0, gcTime: 0, retry: false });
  const remove = useMutation({
    mutationFn: () => api<void>("/api/me/delete", { method: "POST", json: { email: typed, ...(password && { password }) } }),
    // A whole new page: nothing of the account is left in this one.
    onSuccess: () => window.location.replace("/"),
    // What stands in the way may have just changed.
    onError: (error) => void (error instanceof ApiError && error.status === 409 && view.refetch()),
  });
  const plan = view.data;
  const blocked = Boolean(plan?.blockers.length);
  const signInFirst = plan?.confirmWith === "recent-sign-in" && !plan.recentSignIn;
  const ready = plan && !blocked && !signInFirst && typed.trim().toLowerCase() === email.toLowerCase() && (plan.confirmWith !== "password" || password);
  const busy = remove.isPending || remove.isSuccess;
  return (
    <AlertDialog open onOpenChange={(open) => !open && !busy && close()}>
      <AlertDialogContent>
        <form
          method="post"
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (ready && !busy) remove.mutate();
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>{blocked ? "Something needs another owner first" : "Delete your account?"}</AlertDialogTitle>
            <AlertDialogDescription>{blocked ? "Nobody would be left in charge of these:" : "It's deleted at once, and nobody can bring it back. Download your data first if you want to keep it."}</AlertDialogDescription>
          </AlertDialogHeader>
          {view.isPending ? (
            <p role="status" className="text-muted-foreground">Looking at what would go…</p>
          ) : !plan ? (
            <div role="alert" className="grid justify-items-start gap-2"><p className="text-destructive">{said(view.error, "Couldn't work out what would go. Try again.")}</p><Button type="button" size="sm" variant="outline" onClick={() => void view.refetch()}>Try again</Button></div>
          ) : blocked ? (
            <ul className="grid list-disc gap-1.5 pl-4 text-muted-foreground">{plan.blockers.map((blocker) => <Blocker key={`${blocker.kind}${blocker.id}`} blocker={blocker} />)}</ul>
          ) : (
            <>
              <Goes view={plan} />
              {signInFirst ? (
                <p>You sign in without a password, so sign out and in again first. Then delete it within ten minutes.</p>
              ) : (
                <>
                  <Field><FieldLabel htmlFor={`${id}-email`}>Type {email} to confirm</FieldLabel><Input id={`${id}-email`} type="email" autoComplete="off" value={typed} disabled={busy} onChange={(event) => setTyped(event.target.value)} /></Field>
                  {plan.confirmWith === "password" && <Field><FieldLabel htmlFor={`${id}-password`}>Your password</FieldLabel><PasswordInput id={`${id}-password`} autoComplete="current-password" maxLength={128} value={password} disabled={busy} onChange={(event) => setPassword(event.target.value)} /></Field>}
                </>
              )}
            </>
          )}
          {remove.isError && <p role="alert" className="text-destructive">{said(remove.error, "Couldn't reach the server. Check your connection, then see if you're still signed in.")}</p>}
          <AlertDialogFooter>
            <AlertDialogCancel type="button" disabled={busy}>Cancel</AlertDialogCancel>
            {!blocked && !signInFirst && <Button type="submit" variant="destructive" disabled={!ready || busy}>{busy && <Loader2 className="animate-spin" />} Delete my account</Button>}
          </AlertDialogFooter>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function YourData({ email }: { email: string }) {
  const [deleting, setDeleting] = useState(false);
  const download = useMutation({
    mutationFn: async () => {
      const data = await api<unknown>("/api/me/export");
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = "codechatter-my-data.json";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    },
    onError: (error) => toast.error(said(error, "Couldn't download your data. Try again.")),
  });
  return (
    <section aria-labelledby="your-data-heading" className="surface grid min-w-0 gap-4 p-5 sm:p-6">
      <div>
        <h2 id="your-data-heading" className="text-lg font-semibold tracking-[-0.01em]">Your data</h2>
        <p className="text-muted-foreground">Your profile, rooms, messages, activity and what you asked the AI, as a JSON file. A room&apos;s files download from the room itself.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" disabled={download.isPending} onClick={() => download.mutate()}>{download.isPending ? <Loader2 className="animate-spin" /> : <Download />} Download my data</Button>
        <Button size="sm" variant="outline" className="text-destructive" onClick={() => setDeleting(true)}>Delete my account…</Button>
      </div>
      {deleting && <DeleteDialog email={email} close={() => setDeleting(false)} />}
    </section>
  );
}
