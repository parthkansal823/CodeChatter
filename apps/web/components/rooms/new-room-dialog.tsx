"use client";

import { parseRepo, type CreatedRoom, type RepoImportSummary } from "@codechatter/contracts";
import { Check, Copy, Globe2, Lock, Search } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";

import { TemplateIcon } from "@/components/rooms/template-icon";
import { TEMPLATES, type TemplateId } from "@/components/rooms/templates";
import { useCreateRoom } from "@/components/rooms/use-rooms";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ApiError } from "@/lib/api";
import { copyText } from "@/lib/clipboard";
import { cn } from "@/lib/utils";

type Visibility = "private" | "public";
type JoinPolicy = "invite" | "approval" | "open";
type Source = "template" | "github";

/**
 * Make a room from a template or a GitHub repository, then show its invite link once.
 * `initialRepo` opens it on GitHub with that repository filled in (the /new?repo= link).
 */
export function NewRoomDialog({
  trigger,
  defaultOpen = false,
  initialRepo = "",
  initialTemplate = "blank",
  onClosed,
}: {
  trigger?: ReactNode;
  defaultOpen?: boolean;
  initialRepo?: string;
  /** The template chosen when it opens (the dashboard's shortcuts). */
  initialTemplate?: TemplateId;
  onClosed?: () => void;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const [created, setCreated] = useState<CreatedRoom | null>(null);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) {
          setCreated(null);
          onClosed?.();
        }
      }}
    >
      {trigger && <DialogTrigger asChild>{trigger}</DialogTrigger>}
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-xl">
        {created ? (
          <CreatedStep room={created} />
        ) : (
          <FormStep onCreated={setCreated} initialRepo={initialRepo} initialTemplate={initialTemplate} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function FormStep({
  onCreated,
  initialRepo,
  initialTemplate,
}: {
  onCreated: (room: CreatedRoom) => void;
  initialRepo: string;
  initialTemplate: TemplateId;
}) {
  const create = useCreateRoom();
  const [name, setName] = useState("");
  const [source, setSource] = useState<Source>(initialRepo ? "github" : "template");
  const [templateId, setTemplateId] = useState<TemplateId>(initialTemplate);
  const [repoText, setRepoText] = useState(initialRepo);
  const [visibility, setVisibility] = useState<Visibility>("private");
  const [joinPolicy, setJoinPolicy] = useState<JoinPolicy>("invite");
  const [error, setError] = useState<string | null>(null);
  const [repoError, setRepoError] = useState<string | null>(null);
  const [find, setFind] = useState("");
  const words = find.trim().toLowerCase();
  // The chosen one stays in the list, so what you'll get is never out of sight.
  const text = (t: (typeof TEMPLATES)[number]) => `${t.name} ${t.description}`.toLowerCase();
  const begins = (t: (typeof TEMPLATES)[number]) => (t.id === templateId || text(t).split(/[^\p{L}\p{N}]+/u).some((word) => word.startsWith(words)) ? 0 : 1);
  // Words that begin with it come first: "ai" is AI before it's the middle of "main".
  const templates = !words ? TEMPLATES : TEMPLATES.filter((t) => t.id === templateId || text(t).includes(words)).sort((a, b) => begins(a) - begins(b));
  const importing = source === "github";
  const repo = importing ? parseRepo(repoText) : null;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (importing && !repo)
      return setRepoError("Enter a repository as owner/name, or paste its GitHub link.");
    // A room made from a repository is named after it unless you name it.
    const roomName = name.trim() || (repo?.name ?? "");
    if (!roomName) return setError("Give the room a name.");
    setError(null);
    setRepoError(null);
    try {
      onCreated(
        await create.mutateAsync({
          name: roomName,
          ...(repo ? { repo } : { templateId }),
          visibility,
          joinPolicy,
        }),
      );
    } catch (e) {
      const message = e instanceof ApiError ? e.detail : "Couldn't create the room. Try again.";
      if (importing) setRepoError(message);
      else setError(message);
    }
  }

  return (
    <form method="post" onSubmit={submit} noValidate>
      <DialogHeader>
        <DialogTitle>New room</DialogTitle>
        <DialogDescription>
          A shared workspace with files, a terminal and a sandbox to run code. You get a link to invite people.
        </DialogDescription>
      </DialogHeader>

      <div className="mt-6 grid gap-5">
        <Field data-invalid={Boolean(error)}>
          <FieldLabel htmlFor="room-name">Name</FieldLabel>
          <Input
            id="room-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={repo?.name ?? "checkout-service"}
            autoFocus={!initialRepo}
            maxLength={80}
          />
          {error && <p className="text-sm text-destructive">{error}</p>}
        </Field>

        <div className="grid gap-2">
          <div className="flex items-center justify-between gap-3">
            <span id="room-source" className="text-sm font-medium">
              Start from
            </span>
            <div
              role="radiogroup"
              aria-labelledby="room-source"
              className="grid grid-cols-2 rounded-lg bg-secondary p-[3px]"
            >
              {(["template", "github"] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={source === value}
                  onClick={() => setSource(value)}
                  className={cn(
                    "h-8 rounded-md px-3 text-sm text-muted-foreground transition-colors hover:text-foreground sm:h-7",
                    source === value && "bg-card font-medium text-foreground shadow-raised",
                  )}
                >
                  {value === "template" ? "A template" : "GitHub"}
                </button>
              ))}
            </div>
          </div>
          {importing ? (
            <Field data-invalid={Boolean(repoError)}>
              <FieldLabel htmlFor="room-repo">Repository</FieldLabel>
              <Input
                id="room-repo"
                value={repoText}
                onChange={(e) => {
                  setRepoText(e.target.value);
                  setRepoError(null);
                }}
                placeholder="owner/name, or a GitHub link"
                autoFocus
                spellCheck={false}
                autoComplete="off"
              />
              {repoError ? (
                <p className="text-sm text-destructive">{repoError}</p>
              ) : (
                repo && (
                  <p className="text-xs text-muted-foreground">
                    github.com/{repo.owner}/{repo.name},{" "}
                    {repo.ref ? <>at {repo.ref}</> : "its default branch"}
                  </p>
                )
              )}
              <p className="text-xs text-muted-foreground">
                Its files come in, pictures and fonts too. Files over 20 MB stay out. Private repository?{" "}
                <Link href="/settings" className="underline underline-offset-2 hover:text-foreground">
                  Add a GitHub token
                </Link>{" "}
                first.
              </p>
            </Field>
          ) : (
            <div className="overflow-hidden rounded-lg border">
              <div className="flex h-9 items-center gap-2 border-b bg-panel px-3">
                <Search aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
                <input
                  aria-label="Find a template"
                  placeholder="Find a template: Python, React, API…"
                  value={find}
                  onChange={(e) => setFind(e.target.value)}
                  // Enter here picks the only match, rather than making the room.
                  onKeyDown={(e) => {
                    if (e.key !== "Enter") return;
                    e.preventDefault();
                    const match = templates.find((t) => t.id !== templateId) ?? templates[0];
                    if (words && match) setTemplateId(match.id);
                  }}
                  className="h-full min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
                />
              </div>
              <div role="radiogroup" aria-label="Template" className="grid max-h-64 grid-cols-[minmax(0,1fr)] gap-0.5 overflow-y-auto p-1.5 sm:grid-cols-2">
                {templates.map((template) => {
                  const selected = template.id === templateId;
                  return (
                    <button
                      key={template.id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      title={template.description}
                      onClick={() => setTemplateId(template.id)}
                      className={cn(
                        "relative flex w-full items-center gap-2.5 rounded-md border border-transparent px-2 py-1.5 text-left hover:bg-accent focus-visible:-outline-offset-2",
                        selected && "border-brand bg-selected hover:bg-selected",
                      )}
                    >
                      <TemplateIcon template={template} size="sm" />
                      <span className="min-w-0 flex-1">
                        <span className="block font-medium">{template.name}</span>
                        <span className="block truncate text-xs text-muted-foreground">{template.description}</span>
                      </span>
                      {selected && <Check aria-hidden className="size-4 shrink-0" />}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <fieldset>
            <legend className="mb-2 text-sm font-medium">Access</legend>
            <div role="radiogroup" aria-label="Access" className="grid grid-cols-2 rounded-lg bg-secondary p-[3px]">
              {(["private", "public"] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={visibility === value}
                  onClick={() => {
                    setVisibility(value);
                    if (value === "private") setJoinPolicy("invite");
                  }}
                  className={cn(
                    "flex h-8 items-center justify-center gap-1.5 rounded-md text-sm text-muted-foreground transition-colors hover:text-foreground sm:h-7",
                    visibility === value && "bg-card font-medium text-foreground shadow-raised",
                  )}
                >
                  {value === "private" ? <Lock className="size-3.5" /> : <Globe2 className="size-3.5" />}
                  {value === "private" ? "Private" : "Public"}
                </button>
              ))}
            </div>
          </fieldset>
          <Field>
            <FieldLabel htmlFor="join-policy">Who can join</FieldLabel>
            <Select
              value={joinPolicy}
              onValueChange={(v) => setJoinPolicy(v as JoinPolicy)}
              disabled={visibility === "private"}
            >
              <SelectTrigger id="join-policy" className="h-8 w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="invite">People with the invite link</SelectItem>
                <SelectItem value="approval">Anyone, after you approve</SelectItem>
                <SelectItem value="open">Anyone, as a viewer</SelectItem>
              </SelectContent>
            </Select>
          </Field>
        </div>
      </div>

      <DialogFooter className="mt-8">
        <Button type="submit" variant="brand" disabled={create.isPending} aria-busy={create.isPending} className="max-sm:h-11">
          {create.isPending
            ? importing
              ? "Importing…"
              : "Creating…"
            : importing
              ? "Import and create"
              : "Create room"}
        </Button>
      </DialogFooter>
    </form>
  );
}

function CreatedStep({ room }: { room: CreatedRoom }) {
  const router = useRouter();
  const [copied, setCopied] = useState(false);
  const link = `${window.location.origin}/rooms/${room.id}?invite=${room.inviteToken}`;

  async function copy() {
    if (!(await copyText(link)))
      return void toast.error("Couldn’t copy. Select the link and copy it by hand.");
    setCopied(true);
    toast.success("Invite link copied");
    setTimeout(() => setCopied(false), 1600);
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>{room.name} is ready</DialogTitle>
        <DialogDescription>
          Send this link to anyone you want in the room. They join as editors. You can change roles later.
        </DialogDescription>
      </DialogHeader>
      {/* The whole link, wrapped, so it can be read and (one click) selected. */}
      <div className="mt-6 flex items-center gap-2">
        <code className="min-w-0 flex-1 rounded-md border bg-panel px-3 py-2 text-xs break-all select-all">
          {link}
        </code>
        <Button variant="outline" size="icon" onClick={copy} aria-label="Copy invite link">
          {copied ? <Check /> : <Copy />}
        </Button>
      </div>
      <p className="mt-3 text-xs text-muted-foreground">
        Room code <span className="font-mono text-foreground">{room.id}</span>. You can copy the link again, or
        make a new one, from Share in the room.
      </p>
      {room.imported && <ImportedNote imported={room.imported} />}
      <DialogFooter className="mt-8">
        <Button variant="brand" className="max-sm:h-11" onClick={() => router.push(`/rooms/${room.id}` as never)}>Open room</Button>
      </DialogFooter>
    </>
  );
}

/** What came in from GitHub, and what was left out and why. */
function ImportedNote({ imported }: { imported: RepoImportSummary }) {
  const files = (n: number) => `${n.toLocaleString()} ${n === 1 ? "file" : "files"}`;
  return (
    <p role="status" className="mt-3 rounded-md border bg-panel px-3 py-2 text-xs">
      Imported {files(imported.files)} from <span className="font-mono">{imported.repo}</span> (
      {imported.branch}
      {imported.commit && <>, {imported.commit.slice(0, 7)}</>}).
      {imported.skipped > 0 && (
        <span className="text-muted-foreground">
          {" "}
          {imported.truncated
            ? `The room's limit (3,000 files, 25 MB of text and 100 MB of others) was reached, so ${files(imported.skipped)} stayed out.`
            : `${files(imported.skipped)} stayed out: over 20 MB, or a link.`}
        </span>
      )}
      {imported.withoutStore > 0 && (
        <span className="text-muted-foreground"> {files(imported.withoutStore)} stayed out because this server keeps no pictures or other binary files.</span>
      )}
    </p>
  );
}
