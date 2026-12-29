/** An address of its author's choosing for a published page (Docs, Share): what it starts with is the organisation's or the room's, and the rest is theirs. */
"use client";

import { PageName, pageNameFor, type PageAddressView, type SetPageAddress } from "@codechatter/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { toast } from "sonner";
import { titleOf, type PageRecord } from "@codechatter/workspace-model/docs/pages-model";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api, ApiError } from "@/lib/api";

import { useDocs } from "./docs-context";

const keyOf = (roomId: string, pageId: string) => ["page-address", roomId, pageId] as const;
const pathOf = (roomId: string, pageId: string) => `/api/rooms/${roomId}/pages/${pageId}/address` as const;

export function usePageAddress(roomId: string, pageId: string, enabled: boolean) {
  return useQuery({ queryKey: keyOf(roomId, pageId), queryFn: () => api<PageAddressView>(pathOf(roomId, pageId)), enabled, staleTime: 10_000 });
}

export function PageAddressField({ page, address }: { page: PageRecord; address: PageAddressView }) {
  const { roomId, byId } = useDocs();
  const id = useId();
  const client = useQueryClient();
  const [text, setText] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // Another page of this room has it: whose, and whether to take it over is for the person to say.
  const [held, setHeld] = useState<string | null>(null);
  const keep = (view: PageAddressView) => client.setQueryData(keyOf(roomId, page.id), view);
  const save = useMutation({ mutationFn: (input: SetPageAddress | null) => api<PageAddressView>(pathOf(roomId, page.id), input ? { method: "PUT", json: input } : { method: "DELETE" }), onSuccess: keep });
  const send = (input: SetPageAddress | null) =>
    save.mutate(input, {
      onSuccess: () => {
        setText(null);
        setHeld(null);
        toast.success(input ? "The page has its own address." : "The address is gone. The page's long link still works.");
      },
      onError: (error) => setProblem(error instanceof ApiError ? (error.errors?.[0]?.message ?? error.detail) : "It wasn't saved. Check your connection and try again."),
    });
  const submit = () => {
    const name = PageName.safeParse(text ?? "");
    if (!name.success) return setProblem(name.error.issues[0]!.message);
    const other = address.others.find((each) => each.name === name.data);
    if (other && held !== name.data) {
      setHeld(name.data);
      const record = byId.get(other.pageId);
      return setProblem(`“${record ? titleOf(record) : "A page that's gone"}” has that address. Use it for this page instead?`);
    }
    send({ name: name.data, move: Boolean(other) });
  };

  if (text === null) {
    return (
      <div className="flex flex-wrap items-center gap-1.5">
        <Button size="xs" variant="ghost" onClick={() => (setText(address.name ?? pageNameFor(titleOf(page))), setProblem(null), setHeld(null))}>
          {address.name ? "Change the address" : "Choose an address of its own"}
        </Button>
        {address.name && (
          <Button size="xs" variant="ghost" disabled={save.isPending} onClick={() => send(null)}>
            Remove it
          </Button>
        )}
        {address.name && problem && <p role="alert" className="w-full text-xs text-destructive">{problem}</p>}
      </div>
    );
  }
  return (
    <form
      method="post"
      className="grid gap-1.5"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <label htmlFor={id} className="text-xs font-medium">
        Its own address
      </label>
      <div className="flex min-w-0 items-center gap-1">
        <span className="max-w-[45%] shrink-0 truncate font-mono text-xs text-muted-foreground" title={`/p/${address.space}/`}>
          /p/{address.space}/
        </span>
        <Input
          id={id}
          autoFocus
          value={text}
          onChange={(event) => (setText(event.target.value), setProblem(null), setHeld(null))}
          aria-invalid={problem !== null}
          aria-describedby={`${id}-about`}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          placeholder="team-handbook"
          className="h-7 min-w-0 flex-1 font-mono text-xs"
        />
      </div>
      {problem && <p role="alert" className="text-xs [overflow-wrap:anywhere] text-destructive">{problem}</p>}
      <p id={`${id}-about`} className="text-xs text-muted-foreground">
        It&apos;s easier to remember, and to guess: whoever tries it can read the page. The long link works too.
      </p>
      <div className="flex gap-1.5">
        <Button type="submit" size="xs" variant="outline" disabled={save.isPending}>
          {held ? "Use it here" : save.isPending ? "Saving…" : "Save"}
        </Button>
        <Button type="button" size="xs" variant="ghost" onClick={() => (setText(null), setProblem(null), setHeld(null))}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
