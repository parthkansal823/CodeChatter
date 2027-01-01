/** Finding a package and adding it to one of the room's projects: what the registry says of it, what to know first, and one click that runs the install in your Task terminal. */
"use client";

import {
  addPackageCommand, hasDevPackages, listedAs, lookalikeOf, PACKAGE_SOURCES, packageProjects, updatePackageCommand, withRequirement,
  type FoundPackage, type PackageDetails, type PackageDownloads, type PackageNote, type PackageProject, type PackageSearchResponse, type SandboxStatus,
} from "@codechatter/contracts";
import { createFileAtPath, findByPath, setFileText, textOf } from "@codechatter/workspace-model";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Ban, ChevronRight, ExternalLink, Info, Loader2, PackagePlus, Search, TriangleAlert, type LucideIcon } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";

import { useRoom } from "@/components/room/room-context";
import { useProjectFiles } from "@/components/room/setup/project-files";
import { runInTaskTerminal } from "@/components/room/task-runner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ApiError, api } from "@/lib/api";
import { cn } from "@/lib/utils";

const keyOf = (project: PackageProject) => `${project.source} ${project.file}`;
const plain = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
const PER: Record<NonNullable<PackageDownloads>["per"], string> = { week: "a week", month: "a month", "90 days": "in 90 days", ever: "in all" };
const downloadsOf = (downloads: PackageDownloads) => (downloads ? `${plain.format(downloads.count)} downloads ${PER[downloads.per]}` : null);
const dayOf = (date: string) => new Date(date).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
const NOTE: Record<PackageNote["level"], { icon: LucideIcon; tone: string }> = {
  refuse: { icon: Ban, tone: "text-destructive" },
  stop: { icon: TriangleAlert, tone: "text-destructive" },
  look: { icon: TriangleAlert, tone: "text-warning" },
  info: { icon: Info, tone: "text-muted-foreground" },
};

const projectsOf = ({ paths }: { paths: string[] }) => packageProjects(paths);

/** What's typed, once the typing pauses: the registries are asked for words, not letters. */
function useSettled(value: string, ms: number): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

/** A package to open at once: one the room has, whose newest version is wanted. */
export type WantedPackage = { source: PackageProject["source"]; file: string; name: string };

export function AddPackage({ wanted }: { wanted: WantedPackage | null }) {
  const { doc, room } = useRoom();
  const id = useId();
  const projects = useProjectFiles(doc, projectsOf);
  const [chosen, setChosen] = useState<string | null>(wanted && `${wanted.source} ${wanted.file}`);
  const project = projects.find((one) => keyOf(one) === chosen) ?? projects[0];
  const [words, setWords] = useState(wanted?.name ?? "");
  const q = useSettled(words.trim(), 400);
  const [open, setOpen] = useState<string | null>(wanted?.name ?? null);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (wanted) field.current?.focus();
  }, [wanted]);
  const source = project?.source;
  const found = useQuery({
    queryKey: ["packages", source, q],
    queryFn: ({ signal }) => api<PackageSearchResponse>(`/api/rooms/${room.id}/dependencies/search?${new URLSearchParams({ source: source!, q })}`, { signal }),
    enabled: Boolean(source) && q.length > 1,
    staleTime: 5 * 60_000,
    retry: false,
  });
  if (!project) return null;
  const { label, search } = PACKAGE_SOURCES[project.source];
  const meant = lookalikeOf(project.source, q);

  return (
    <section aria-label="Add a package" className="grid shrink-0 gap-2 border-b p-3">
      <h3 className="font-medium">Add a package</h3>
      {projects.length > 1 && (
        <div className="flex min-w-0 items-center gap-2">
          <label htmlFor={`${id}-to`} className="shrink-0 text-muted-foreground">To</label>
          <select id={`${id}-to`} className="h-7 min-w-0 flex-1 rounded-md border bg-background px-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring" value={keyOf(project)} onChange={(event) => { setChosen(event.target.value); setOpen(null); }}>
            {projects.map((one) => <option key={keyOf(one)} value={keyOf(one)}>{one.file}{one.made ? "" : " (new)"}</option>)}
          </select>
        </div>
      )}
      <div className="relative">
        <Search aria-hidden className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input ref={field} aria-label={search ? `Search ${label}` : `A package's name on ${label}`} className="h-7 pl-7 text-xs" placeholder={search ? `Search ${label}` : project.source === "Go" ? "github.com/google/uuid" : `Its exact name on ${label}`} maxLength={100} autoComplete="off" spellCheck={false} value={words} onChange={(event) => { setWords(event.target.value); setOpen(null); }} />
      </div>
      <div aria-live="polite" className="empty:hidden">
        {found.isFetching && <p className="flex items-center gap-1.5 text-muted-foreground"><Loader2 aria-hidden className="size-3.5 animate-spin" />Looking on {label}</p>}
        {found.isError && !found.isFetching && <p className="text-destructive">{found.error instanceof ApiError ? found.error.detail : `Couldn't ask ${label}. Try again.`}</p>}
        {found.data && !found.isFetching && found.data.packages.length === 0 && (
          <p className="break-words text-muted-foreground">
            {search ? `Nothing on ${label} for “${q}”.` : `${label} has no package called “${q}”.`}{" "}
            {meant && <>Did you mean <Button variant="link" size="xs" className="h-auto min-h-6 p-0 text-xs" onClick={() => setWords(meant)}>{meant}</Button>?</>}
          </p>
        )}
      </div>
      {found.data && found.data.packages.length > 0 && (
        <ul aria-label="Packages found" className="grid max-h-96 min-w-0 overflow-y-auto rounded-md border">
          {found.data.packages.map((one, index) => {
            // The one that's wanted comes first, maybe with its name written another way.
            const isOpen = open === one.name || (index === 0 && open !== null && open === wanted?.name);
            return (
              <li key={one.name} className="min-w-0 border-b last:border-b-0">
                <FoundRow found={one} open={isOpen} toggle={() => setOpen(isOpen ? null : one.name)} />
                {isOpen && <Details key={`${keyOf(project)} ${one.name}`} project={project} name={one.name} />}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function FoundRow({ found, open, toggle }: { found: FoundPackage; open: boolean; toggle: () => void }) {
  return (
    <button type="button" aria-expanded={open} onClick={toggle} className="grid w-full min-w-0 grid-cols-[auto_minmax(0,1fr)] items-start gap-x-1.5 px-2 py-1.5 text-left outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
      <ChevronRight aria-hidden className={cn("mt-0.5 size-3.5 text-muted-foreground transition-transform", open && "rotate-90")} />
      <span className="grid min-w-0 gap-0.5">
        <span className="font-mono font-medium break-all">{found.name} {found.version && <span className="font-normal text-muted-foreground">{found.version}</span>}</span>
        {found.description && <span className={cn("break-words text-muted-foreground", !open && "line-clamp-2")}>{found.description}</span>}
        {found.downloads && <span className="text-muted-foreground tabular-nums">{downloadsOf(found.downloads)}</span>}
      </span>
    </button>
  );
}

function Details({ project, name }: { project: PackageProject; name: string }) {
  const { room, doc, can, me } = useRoom();
  const queryClient = useQueryClient();
  const { label, page } = PACKAGE_SOURCES[project.source];
  const details = useQuery({
    queryKey: ["package", project.source, name],
    queryFn: ({ signal }) => api<PackageDetails>(`/api/rooms/${room.id}/dependencies/package?${new URLSearchParams({ source: project.source, name })}`, { signal }),
    staleTime: 5 * 60_000,
    retry: false,
  });
  // Whether package installs are on (the Ports panel's query, shared).
  const sandbox = useQuery({ queryKey: ["sandbox", room.id], queryFn: () => api<SandboxStatus>(`/api/rooms/${room.id}/sandbox`), refetchInterval: 15_000 });
  const installs = Boolean(sandbox.data?.installs);
  const canAllow = can("sandbox.network") && room.policy.internet;
  const listed = () => listedAs(project.source, textOf(doc, findByPath(doc, project.file)?.id ?? "")?.toString() ?? "", details.data?.name ?? name);
  const add = useMutation({
    mutationFn: async ({ facts, dev }: { facts: PackageDetails; dev: boolean }) => {
      const as = listed();
      const command = as
        ? updatePackageCommand(project.tool, project.source, facts.name, facts.version, as === "dev")
        : addPackageCommand(project.tool, project.source, facts.name, facts.version, dev);
      if (!command) throw new Error("That package can't be added from here.");
      let list: string | null = null;
      const file = findByPath(doc, project.file);
      if (project.tool === "pip") {
        list = withRequirement((file && textOf(doc, file.id)?.toString()) ?? "", facts.name, facts.version);
        if (list === null) throw new Error(`${project.file} names each package's hash, so the tool that wrote it has to add this one.`);
      }
      if (!installs) await api(`/api/rooms/${room.id}/sandbox/installs`, { method: "PUT" });
      if (list !== null) {
        if (file) setFileText(doc, file.id, list);
        else createFileAtPath(doc, project.file, list, me.user.id);
      }
      runInTaskTerminal(`${as ? "Update" : "Add"} ${facts.name}`, command, project.folder);
    },
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["sandbox", room.id] }),
    onError: (error) => toast.error(error instanceof ApiError ? error.detail : error.message),
  });

  if (details.isPending) return <p className="flex items-center gap-1.5 px-2 pb-2 pl-7 text-muted-foreground"><Loader2 aria-hidden className="size-3.5 animate-spin" />Checking it</p>;
  if (details.isError) return <p role="alert" className="px-2 pb-2 pl-7 text-destructive">{details.error instanceof ApiError ? details.error.detail : `Couldn't ask ${label}. Try again.`}</p>;
  const facts = details.data;
  const refused = facts.notes.some((note) => note.level === "refuse");
  const anyway = facts.notes.some((note) => note.level === "stop");
  const allowed = installs || canAllow;
  const has = listed() !== null;
  const does = has ? `update to ${facts.version}` : "add";
  const verb = `${installs ? does[0]!.toUpperCase() + does.slice(1) : `Allow installs and ${does}`}${anyway ? " anyway" : ""}`;
  return (
    <div className="grid min-w-0 gap-2 px-2 pb-2 pl-7">
      <p className="break-words text-muted-foreground">
        {[facts.version, facts.license, facts.published && `out ${dayOf(facts.published)}`].filter(Boolean).join(" · ")}{" · "}
        <a href={page(facts.name)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 underline underline-offset-2 hover:text-foreground">{label}<ExternalLink aria-hidden className="size-3" /></a>
      </p>
      {facts.notes.length > 0 && (
        <ul aria-label="What to know first" className="grid gap-1">
          {facts.notes.map((note) => {
            const { icon: Icon, tone } = NOTE[note.level];
            return <li key={note.text} className="grid grid-cols-[auto_minmax(0,1fr)] gap-1.5"><Icon aria-hidden className={cn("mt-0.5 size-3.5", tone)} /><span className="break-words">{note.text}</span></li>;
          })}
        </ul>
      )}
      {facts.vulns.length > 0 && (
        <p className="break-words text-muted-foreground">
          {facts.vulns.slice(0, 5).map((vuln, index) => <span key={vuln.id}>{index > 0 && ", "}<a href={vuln.url} target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-foreground">{vuln.id}</a></span>)}
          {facts.vulns.length > 5 && ` and ${facts.vulns.length - 5} more`}
        </p>
      )}
      {refused ? null : !allowed ? (
        <p className="text-muted-foreground">{room.policy.internet ? "Package installs are off. The room's owner can allow them in the Ports tab." : "The room's organisation doesn't allow package installs."}</p>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button size="xs" variant={anyway ? "outline" : "default"} disabled={add.isPending || sandbox.isPending} onClick={() => add.mutate({ facts, dev: false })}>
            {add.isPending ? <Loader2 className="animate-spin" /> : <PackagePlus />}{verb}
          </Button>
          {hasDevPackages(project.tool) && !has && <Button size="xs" variant="ghost" disabled={add.isPending || sandbox.isPending} onClick={() => add.mutate({ facts, dev: true })}>{installs ? "Add" : "Allow and add"} for development{anyway ? " anyway" : ""}</Button>}
        </div>
      )}
    </div>
  );
}
