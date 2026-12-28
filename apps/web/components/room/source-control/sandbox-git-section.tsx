"use client";

import type { GitChange, GitRepository, GitStatus } from "@codechatter/contracts";
import { findByPath, listTree, type TreeNode } from "@codechatter/workspace-model";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight, FolderGit2, FolderPlus, GitBranch, GitBranchPlus, Minus, Plus, Undo2 } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";

import { useEditorUi } from "@/components/room/editor/ui-store";
import { FileIcon } from "@/components/room/file-icon";
import { useRoom } from "@/components/room/room-context";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ApiError } from "@/lib/api";
import { formatRelativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";

import { gitKey, gitRequest, roomPath, useGitApply, useGitStatus, useRepositories } from "./sandbox-git";

const OPEN_KEY = "cc:sandbox-git-open";
const MARK_LABEL: Record<string, string> = { M: "changed", A: "added", D: "deleted", R: "renamed", C: "copied", T: "type changed", "?": "new" };
const message = (error: unknown, fallback: string) => (error instanceof ApiError ? error.detail : error instanceof Error ? error.message : fallback);

function readOpen(fallback: boolean): boolean {
  try {
    const stored = localStorage.getItem(OPEN_KEY);
    return stored === null ? fallback : stored === "1";
  } catch {
    return fallback;
  }
}

/**
 * The Source Control view's "Git in the sandbox": a real git repository at the room's top
 * folder or in a folder of it, kept in its sandbox. With more than one, a chooser says which. Stage, commit (as you), branch and look back through its
 * history; a branch switch or a discard changes the room's files for everyone, through
 * the sandbox's file sync. Needs Run rights (git runs in the sandbox); changes need edit
 * rights too. Collapsed by default in a room that's on GitHub, whose own section is above.
 */
export function SandboxGitSection({ onGitHub }: { onGitHub: boolean }) {
  const { can } = useRoom();
  const [open, setOpen] = useState(() => readOpen(!onGitHub));
  if (!can("code.run")) return null;
  const toggle = () => {
    setOpen(!open);
    try {
      localStorage.setItem(OPEN_KEY, open ? "0" : "1");
    } catch {
      // Private windows: the choice just isn't remembered.
    }
  };
  return (
    <section aria-label="Git in the sandbox" className="shrink-0 border-t">
      <button
        type="button"
        aria-expanded={open}
        onClick={toggle}
        className="flex h-7 w-full items-center gap-1 px-2 text-xs font-medium text-muted-foreground hover:text-foreground"
      >
        <ChevronRight className={cn("size-3.5 transition-transform", open && "rotate-90")} />
        Git in the sandbox
      </button>
      {open && (
        <div className="max-h-[55vh] overflow-x-hidden overflow-y-auto">
          <Body />
        </div>
      )}
    </section>
  );
}

/** Where a repository can be made: the room's folders, as deep as they're looked for (the runner's git-repositories.ts). */
function foldersOf(tree: TreeNode[], depth = 3): string[] {
  return tree.flatMap((node) => (node.kind === "folder" ? [node.path, ...(depth > 1 ? foldersOf(node.children, depth - 1) : [])] : []));
}

const TOP = "The room's top folder";
/** The repository's and the branch's choosers: an icon, then the name beside it. */
const PICKER = "min-w-0 flex-1 text-xs data-[size=sm]:h-7 *:data-[slot=select-value]:flex-1";

function Body() {
  const { can } = useRoom();
  const { repositories, repository, loading, choose, reload } = useRepositories();
  const [making, setMaking] = useState(false);
  const editable = can("files.edit");
  const made = async (folder: string) => {
    await reload();
    choose(folder);
    setMaking(false);
  };
  if (loading) return <p className="px-3 pb-2 text-xs text-muted-foreground">Checking the sandbox…</p>;
  return (
    <>
      {repositories.length > 0 && (editable || repositories.length > 1) && (
        <div className="flex min-w-0 items-center gap-1 px-3 pb-2">
          {repositories.length > 1 ? (
            <Select value={repository || "."} onValueChange={(folder) => choose(folder === "." ? "" : folder)}>
              <SelectTrigger size="sm" aria-label="Repository" title="Which repository this shows" className={PICKER}>
                <FolderGit2 className="size-3.5" />
                <SelectValue>
                  <span className="truncate">{repository || TOP}</span>
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {repositories.map(({ folder, branch }) => (
                  <SelectItem key={folder} value={folder || "."}>
                    {folder || TOP}
                    <span className="ml-2 text-muted-foreground">{branch ?? "no branch"}</span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <span className="flex min-w-0 flex-1 items-center gap-1.5 text-xs text-muted-foreground">
              <FolderGit2 aria-hidden className="size-3.5 shrink-0" />
              <span className="truncate">{repository || TOP}</span>
            </span>
          )}
          {editable && (
            <Button variant="outline" size="icon-sm" aria-label="New repository in a folder" title="New repository in a folder" aria-expanded={making} className="size-7 shrink-0" onClick={() => setMaking(!making)}>
              <FolderPlus />
            </Button>
          )}
        </div>
      )}
      {making && <NewRepository repositories={repositories} onMade={made} onClose={() => setMaking(false)} />}
      {/* Another repository starts afresh: no message or branch name from the last one. */}
      <Panel key={repository} repository={repository} editable={editable} onMake={() => setMaking(true)} onMade={made} />
    </>
  );
}

/** Makes a repository in one of the room's folders that has none. */
function NewRepository({ repositories, onMade, onClose }: { repositories: GitRepository[]; onMade: (folder: string) => Promise<void>; onClose: () => void }) {
  const { room, doc } = useRoom();
  const [folder, setFolder] = useState("");
  const [busy, setBusy] = useState(false);
  const taken = new Set(repositories.map((each) => each.folder));
  const folders = foldersOf(listTree(doc)).filter((each) => !taken.has(each));
  if (folders.length === 0) return <p className="px-3 pb-2 text-xs text-muted-foreground">{taken.size > 1 ? "Every folder here has its repository." : "There's no folder here yet. Make one in Files first."}</p>;
  const make = async () => {
    setBusy(true);
    try {
      await gitRequest(room.id, doc, folder, { op: "init" });
      toast.success(`Made a git repository in ${folder}, on main.`);
      await onMade(folder);
    } catch (error) {
      toast.error(message(error, "Git couldn't do that."));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="grid gap-1.5 px-3 pb-3">
      <Select value={folder} onValueChange={setFolder}>
        <SelectTrigger size="sm" aria-label="Folder for the new repository" className="w-full min-w-0 text-xs data-[size=sm]:h-7">
          <SelectValue placeholder="Choose a folder" />
        </SelectTrigger>
        <SelectContent>
          {folders.map((each) => (
            <SelectItem key={each} value={each}>
              {each}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <div className="flex justify-end gap-1.5">
        <Button size="xs" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button size="xs" disabled={!folder || busy} onClick={() => void make()}>
          {busy ? "Making…" : "Make repository"}
        </Button>
      </div>
    </div>
  );
}

function Panel({ repository, editable, onMake, onMade }: { repository: string; editable: boolean; onMake: () => void; onMade: (folder: string) => Promise<void> }) {
  const { room, doc } = useRoom();
  const status = useGitStatus(repository, true);
  const apply = useGitApply(repository);
  const [busy, setBusy] = useState<string | null>(null);

  const run = async (what: string, action: () => Promise<{ status: GitStatus }>, options: { history?: boolean; done?: string } = {}) => {
    setBusy(what);
    try {
      const result = await action();
      apply(result.status, { history: options.history });
      if (options.done) toast.success(options.done);
      return true;
    } catch (error) {
      toast.error(message(error, "Git couldn't do that."));
      return false;
    } finally {
      setBusy(null);
    }
  };

  if (status.isPending) return <p className="px-3 pb-2 text-xs text-muted-foreground">Checking the sandbox…</p>;
  if (status.isError)
    return (
      <div className="grid gap-1.5 px-3 pb-3 text-xs">
        <p className="text-destructive">{message(status.error, "Couldn't reach the sandbox.")}</p>
        <Button size="xs" variant="outline" className="justify-self-start" onClick={() => void status.refetch()}>
          Try again
        </Button>
      </div>
    );
  const now = status.data;
  if (!now.repo)
    return (
      <div className="grid gap-2 px-3 pb-3 text-xs">
        <p className="text-muted-foreground">
          Keep a git history of this room in its sandbox: commit, branch and compare, here or with <span className="font-mono">git</span> in a terminal.
        </p>
        {editable && (
          <div className="flex flex-wrap gap-1.5">
            <Button
              size="sm"
              disabled={busy !== null}
              onClick={() => void run("init", () => gitRequest(room.id, doc, repository, { op: "init" }), { done: "Made a git repository on main." }).then((ok) => (ok ? onMade(repository) : undefined))}
            >
              {busy === "init" ? "Initialising…" : "Initialise a repository"}
            </Button>
            {!repository && (
              <Button size="sm" variant="ghost" disabled={busy !== null} onClick={onMake}>
                In a folder…
              </Button>
            )}
          </div>
        )}
      </div>
    );
  return <Repo repository={repository} status={now} busy={busy} editable={editable} run={run} />;
}

function Repo({
  repository,
  status,
  busy,
  editable,
  run,
}: {
  repository: string;
  status: Extract<GitStatus, { repo: true }>;
  busy: string | null;
  editable: boolean;
  run: (what: string, action: () => Promise<{ status: GitStatus }>, options?: { history?: boolean; done?: string }) => Promise<boolean>;
}) {
  const { room, doc } = useRoom();
  const [commitMessage, setCommitMessage] = useState("");
  const [newBranch, setNewBranch] = useState<string | null>(null);
  const [discarding, setDiscarding] = useState<GitChange[] | null>(null);
  const [branchesWanted, setBranchesWanted] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const messageId = useId();
  const branches = useQuery({
    queryKey: gitKey(room.id, repository, "branches"),
    queryFn: () => gitRequest(room.id, doc, repository, { op: "branches" }),
    enabled: branchesWanted,
    staleTime: 10_000,
  });
  const history = useQuery({
    queryKey: gitKey(room.id, repository, "log"),
    queryFn: async () => (await gitRequest(room.id, doc, repository, { op: "log", limit: 15 })).commits,
    enabled: historyOpen,
    staleTime: 10_000,
  });
  const staged = status.changes.filter((change) => change.staged);
  const unstaged = status.changes.filter((change) => change.unstaged);
  const idle = busy === null;

  const commit = async () => {
    const text = commitMessage.trim();
    if (!text) return void toast.error("Write a commit message.");
    const all = staged.length === 0;
    let made = "";
    const ok = await run(
      "commit",
      async () => {
        const result = await gitRequest(room.id, doc, repository, { op: "commit", message: text, all });
        made = result.commit;
        return result;
      },
      { history: true },
    );
    if (ok) {
      setCommitMessage("");
      toast.success(`Committed ${made} on ${status.branch ?? "a detached HEAD"}.`);
    }
  };

  const switchTo = (branch: string, create: boolean) =>
    run(create ? "branch" : "switch", () => gitRequest(room.id, doc, repository, { op: "checkout", branch, create }), {
      history: true,
      done: create ? `Made ${branch} and switched to it.` : `Switched to ${branch}. The room's files now follow it.`,
    });

  return (
    <div className="grid min-w-0 gap-2 px-3 pb-3 text-xs">
      <div className="flex min-w-0 items-center gap-1">
        <Select
          value={status.branch ?? ""}
          onOpenChange={(next) => next && setBranchesWanted(true)}
          onValueChange={(branch) => branch && branch !== status.branch && void switchTo(branch, false)}
          disabled={!editable || !idle}
        >
          <SelectTrigger size="sm" aria-label="Sandbox branch" className={PICKER} title="Switch branch">
            <GitBranch className="size-3.5" />
            <SelectValue placeholder={status.head ? `Detached at ${status.head}` : "No commits yet"}>
              {status.branch && <span className="truncate">{status.branch}</span>}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {(branches.data?.branches ?? (status.branch ? [{ name: status.branch, short: status.head ?? "", current: true }] : [])).map((branch) => (
              <SelectItem key={branch.name} value={branch.name}>
                {branch.name}
                {branch.short && <span className="ml-2 font-mono text-muted-foreground">{branch.short}</span>}
              </SelectItem>
            ))}
            {branches.isPending && branchesWanted && <p className="px-2 py-1 text-xs text-muted-foreground">Loading branches…</p>}
          </SelectContent>
        </Select>
        {editable && (
          <Button
            variant="outline"
            size="icon-sm"
            aria-label="New branch"
            disabled={!idle || !status.head}
            title={status.head ? "New branch from here" : "Commit once first"}
            className="size-7 shrink-0"
            onClick={() => setNewBranch("")}
          >
            <GitBranchPlus />
          </Button>
        )}
      </div>
      {newBranch !== null && (
        <form
          className="flex gap-1"
          onSubmit={(event) => {
            event.preventDefault();
            const name = newBranch.trim();
            if (name) void switchTo(name, true).then((ok) => ok && setNewBranch(null));
          }}
        >
          <Input
            autoFocus
            aria-label="New branch name"
            value={newBranch}
            onChange={(event) => setNewBranch(event.target.value)}
            onKeyDown={(event) => event.key === "Escape" && setNewBranch(null)}
            placeholder="feature/my-change"
            spellCheck={false}
            className="h-7 font-mono text-xs"
          />
          <Button size="xs" type="submit" disabled={!idle || !newBranch.trim()}>
            {busy === "branch" ? "Making…" : "Make"}
          </Button>
        </form>
      )}

      {editable && (
        <>
          <label htmlFor={messageId} className="sr-only">
            Commit message for the sandbox repository
          </label>
          <Textarea
            id={messageId}
            value={commitMessage}
            onChange={(event) => setCommitMessage(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
                event.preventDefault();
                event.stopPropagation();
                void commit();
              }
            }}
            data-own-run-key
            placeholder={`Message (Ctrl+Enter commits to ${status.branch ?? "HEAD"})`}
            className="min-h-14 resize-y text-xs"
          />
          <Button size="sm" disabled={!idle || status.changes.length === 0} onClick={() => void commit()}>
            {busy === "commit" ? "Committing…" : staged.length ? `Commit (${staged.length})` : `Commit all${unstaged.length ? ` (${unstaged.length})` : ""}`}
          </Button>
        </>
      )}

      {staged.length > 0 && (
        <ChangeList
          repository={repository}
          title="Staged"
          changes={staged}
          side="staged"
          editable={editable && idle}
          action={{ label: "Unstage", icon: <Minus />, run: (paths) => void run("unstage", () => gitRequest(room.id, doc, repository, { op: "unstage", paths })) }}
        />
      )}
      <ChangeList
        repository={repository}
        title="Changes"
        changes={unstaged}
        side="unstaged"
        editable={editable && idle}
        empty={status.changes.length === 0 ? `Nothing changed since ${status.head ?? "the start"}.` : "Everything is staged."}
        action={{ label: "Stage", icon: <Plus />, run: (paths) => void run("stage", () => gitRequest(room.id, doc, repository, { op: "stage", paths })) }}
        onDiscard={(changes) => setDiscarding(changes)}
      />
      {status.more > 0 && <p className="text-muted-foreground">…and {status.more} more changes not shown.</p>}

      <button
        type="button"
        aria-expanded={historyOpen}
        onClick={() => setHistoryOpen(!historyOpen)}
        className="flex items-center gap-1 justify-self-start font-medium text-muted-foreground hover:text-foreground"
      >
        <ChevronRight className={cn("size-3.5 transition-transform", historyOpen && "rotate-90")} />
        History
      </button>
      {historyOpen && (
        <ol aria-label="Sandbox commits" className="grid gap-1">
          {history.isPending ? (
            <li className="text-muted-foreground">Loading…</li>
          ) : !history.data?.length ? (
            <li className="text-muted-foreground">No commits yet.</li>
          ) : (
            history.data.map((commit) => (
              <li key={commit.id} className="grid gap-0.5" title={`${commit.id}\n${commit.author} <${commit.email}>`}>
                <span className="truncate">
                  <span className="mr-1.5 font-mono text-muted-foreground">{commit.short}</span>
                  {commit.subject}
                </span>
                <span className="text-muted-foreground">
                  {commit.author}, {formatRelativeTime(commit.at)}
                </span>
              </li>
            ))
          )}
        </ol>
      )}

      <AlertDialog open={discarding !== null} onOpenChange={(next) => !next && setDiscarding(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Discard {discarding?.length === 1 ? discarding[0]!.path : `${discarding?.length ?? 0} changes`}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              Changed files go back to the last commit, and new ones are deleted, for everyone in the room. This can&apos;t be undone from here (History has the room&apos;s checkpoints).
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep them</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                const paths = (discarding ?? []).map((change) => change.path);
                setDiscarding(null);
                if (paths.length) void run("discard", () => gitRequest(room.id, doc, repository, { op: "discard", paths }), { done: paths.length === 1 ? `Discarded ${paths[0]}.` : `Discarded ${paths.length} changes.` });
              }}
            >
              Discard
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function ChangeList({
  repository,
  title,
  changes,
  side,
  editable,
  empty,
  action,
  onDiscard,
}: {
  repository: string;
  title: string;
  changes: GitChange[];
  side: "staged" | "unstaged";
  editable: boolean;
  empty?: string;
  action: { label: string; icon: React.ReactNode; run: (paths: string[]) => void };
  onDiscard?: (changes: GitChange[]) => void;
}) {
  const { doc } = useRoom();
  return (
    <div className="grid gap-0.5">
      <div className="flex h-6 items-center gap-1 font-medium text-muted-foreground">
        {title}
        <span className="ml-1 font-mono">{changes.length}</span>
        {editable && changes.length > 0 && (
          <span className="ml-auto flex">
            {onDiscard && (
              <Button variant="ghost" size="icon-xs" aria-label={`Discard all ${title.toLowerCase()}`} title="Discard all" onClick={() => onDiscard(changes)}>
                <Undo2 />
              </Button>
            )}
            <Button variant="ghost" size="icon-xs" aria-label={`${action.label} all`} title={`${action.label} all`} onClick={() => action.run(changes.map((change) => change.path))}>
              {action.icon}
            </Button>
          </span>
        )}
      </div>
      {changes.length === 0 ? (
        empty && <p className="text-muted-foreground">{empty}</p>
      ) : (
        <ul aria-label={`Sandbox ${title.toLowerCase()}`}>
          {changes.map((change) => {
            const markLetter = side === "staged" ? change.staged! : change.unstaged!;
            const deleted = markLetter === "D";
            const slash = change.path.lastIndexOf("/");
            const label = `${change.path}, ${change.conflict ? "conflicted" : MARK_LABEL[markLetter] ?? "changed"}`;
            return (
              <li key={`${side}:${change.path}`} className="group flex h-6 items-center gap-1 rounded-sm pr-0.5 hover:bg-accent">
                <button
                  type="button"
                  aria-label={label}
                  title={`${change.path}: compare with the last commit`}
                  className={cn("flex min-w-0 flex-1 items-center gap-1.5 text-left", deleted && "line-through")}
                  onClick={() => {
                    if (!findByPath(doc, roomPath(repository, change.path)) && !deleted) return;
                    useEditorUi.getState().setGitDiff({ repository, path: change.path });
                  }}
                >
                  <FileIcon name={change.path.slice(slash + 1)} />
                  <span className="truncate">{change.path.slice(slash + 1)}</span>
                  {slash > 0 && <span className="min-w-0 truncate text-muted-foreground">{change.path.slice(0, slash)}</span>}
                </button>
                {editable && onDiscard && (
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label={`Discard ${change.path}`}
                    title="Discard: back to the last commit"
                    className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                    onClick={() => onDiscard([change])}
                  >
                    <Undo2 />
                  </Button>
                )}
                {editable && (
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label={`${action.label} ${change.path}`}
                    title={action.label}
                    className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                    onClick={() => action.run([change.path])}
                  >
                    {action.icon}
                  </Button>
                )}
                <span
                  aria-hidden
                  className={cn(
                    "w-3 shrink-0 text-center font-mono",
                    change.conflict ? "text-destructive" : markLetter === "A" || markLetter === "?" ? "text-brand-text" : deleted ? "text-destructive" : "text-muted-foreground",
                  )}
                >
                  {change.conflict ? "!" : markLetter === "?" ? "U" : markLetter}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
