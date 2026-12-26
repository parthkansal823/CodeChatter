/** How a room's app starts, as a form: what its files say it is, or any command at all. Saving writes room.json, which everyone in the room shares. */
"use client";

import { DATABASES, DATABASE_KINDS, detectApps, portIn, ROOM_CONFIG_PATH, type DatabaseKind, type DetectedApp, type RoomConfig } from "@codechatter/contracts";
import { flatten, listTree, textOf } from "@codechatter/workspace-model";
import { Play, Save, Sparkles, Square } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type * as Y from "yjs";

import { useRoom } from "@/components/room/room-context";
import { askOnce } from "@/components/room/tools/ai/ask-once";
import { useCandidateAiOff } from "@/components/room/tools/interview/use-interview";
import { useAiStatus } from "@/components/room/use-ai-status";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import { setupContext, setupFrom } from "./ai-setup";
import { readRoomConfig, toolsIn, updateRoomConfig } from "./room-config";

type Form = { install: string; installed: string; dev: string; port: string; tools: string; databases: DatabaseKind[] };
const formOf = (config: RoomConfig | null | undefined): Form => ({
  install: config?.install ?? "",
  installed: config?.installed ?? "",
  dev: config?.dev ?? "",
  port: config?.port ? String(config.port) : "",
  tools: config?.tools?.join(", ") ?? "",
  databases: config?.databases ?? [],
});

function filesOf(doc: Y.Doc): { paths: string[]; read: (path: string) => string } {
  const files = new Map(flatten(listTree(doc)).filter((node) => node.kind === "file").map((node) => [node.path, node.id]));
  // A manifest is small; nothing here needs more of a file than this.
  return { paths: [...files.keys()], read: (path) => textOf(doc, files.get(path) ?? "")?.toString().slice(0, 100_000) ?? "" };
}
const appsIn = (doc: Y.Doc): DetectedApp[] => detectApps(filesOf(doc));

/** The apps in the room's files, looked for again a moment after anyone changes them. */
function useDetected(doc: Y.Doc): DetectedApp[] {
  const [apps, setApps] = useState(() => appsIn(doc));
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onUpdate = () => {
      clearTimeout(timer);
      timer = setTimeout(() => setApps(appsIn(doc)), 500);
    };
    doc.on("update", onUpdate);
    return () => {
      clearTimeout(timer);
      doc.off("update", onUpdate);
    };
  }, [doc]);
  return apps;
}

/** Ask the AI how the project starts: `fill` gets the settings it found. It reads the project's own words, so what it finds is only ever put in the form. */
function useAskAi(fill: (config: RoomConfig) => void) {
  const { room, doc, can } = useRoom();
  const candidateAiOff = useCandidateAiOff();
  const offered = useAiStatus().data?.configured === true && can("room.chat") && !candidateAiOff;
  const [asking, setAsking] = useState(false);
  const [said, setSaid] = useState<{ text: string; problem: boolean } | null>(null);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);
  const ask = async () => {
    const mine = new AbortController();
    abort.current = mine;
    setAsking(true);
    setSaid(null);
    try {
      const { paths, read } = filesOf(doc);
      const answer = await askOnce(
        room.id,
        { mode: "setup", messages: [{ role: "user", content: "How does this project's app start?" }], context: setupContext(paths, read) },
        AbortSignal.any([mine.signal, AbortSignal.timeout(180_000)]),
        { refused: "The model declined to answer.", tooLong: "The model's answer was cut off. Try again." },
      );
      if (mine.signal.aborted) return;
      const found = setupFrom(answer);
      if (found) fill(found.config);
      setSaid(found ? { text: `${found.why || "The AI filled this in."} Check the commands before you start it.`, problem: false } : { text: "The AI couldn't tell how this starts from its files. A README that says it helps.", problem: true });
    } catch (problem) {
      if (!mine.signal.aborted) setSaid({ text: problem instanceof DOMException && problem.name === "TimeoutError" ? "The AI took too long. Try again." : problem instanceof Error ? problem.message : "Couldn't ask the AI. Try again.", problem: true });
    } finally {
      if (abort.current === mine) setAsking(false);
    }
  };
  const stop = () => {
    abort.current?.abort();
    setAsking(false);
  };
  return { offered, asking, said, ask, stop };
}

export function DevSetup({ onSaved, onCancel }: { onSaved: (start: boolean) => void; onCancel?: () => void }) {
  const { doc, me } = useRoom();
  const id = useId();
  const apps = useDetected(doc);
  const [existing] = useState(() => readRoomConfig(doc));
  // Until someone types or picks, the form is what the files say, which may still be arriving.
  const [edited, setEdited] = useState<Form | null>(existing?.dev ? formOf(existing) : null);
  const [picked, setPicked] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const form = edited ?? formOf(apps[picked]?.config);
  const set = (change: Partial<Form>) => setEdited({ ...form, ...change });
  const ai = useAskAi((config) => setEdited(formOf(config)));
  const notes = apps[picked]?.notes ?? [];
  const same = (app: DetectedApp) => JSON.stringify(formOf(app.config)) === JSON.stringify(form);

  const save = (start: boolean) => {
    const port = form.port.trim() ? Number(form.port) : portIn(form.dev);
    if (port !== undefined && !(Number.isInteger(port) && port >= 1 && port <= 65535)) return setError("The port is a number from 1 to 65535.");
    const problem = updateRoomConfig(
      doc,
      { install: form.install.trim(), installed: form.install.trim() ? form.installed.trim() : "", dev: form.dev.trim(), port, tools: toolsIn(form.tools), databases: form.databases },
      me.user.id,
    );
    if (problem) return setError(problem);
    onSaved(start);
  };

  const field = (name: "install" | "installed" | "dev" | "tools", label: string, placeholder: string, hint?: string) => (
    <div className="grid gap-1.5">
      <Label htmlFor={`${id}-${name}`}>{label}</Label>
      <Input id={`${id}-${name}`} spellCheck={false} className="font-mono" value={form[name]} placeholder={placeholder} onChange={(event) => set({ [name]: event.target.value })} />
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );

  return (
    <form
      aria-label="How this room starts"
      className="mx-auto grid max-w-xl gap-4 px-6 py-5 text-left"
      onSubmit={(event) => {
        event.preventDefault();
        if (form.dev.trim()) save(true);
      }}
    >
      <div>
        <h3 className="text-sm font-medium">How does this room&apos;s app start?</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          {apps.length > 0 ? "Worked out from the room's files. Change anything that isn't right." : "Any language and any framework: give the command that starts it."}
        </p>
      </div>
      {apps.length > 0 && (
        <div role="group" aria-label="Found in this room" className="flex flex-wrap gap-1.5">
          {apps.map((app, index) => (
            <Button
              key={app.because}
              type="button"
              size="xs"
              variant={same(app) ? "secondary" : "outline"}
              aria-pressed={same(app)}
              title={`From ${app.because}`}
              onClick={() => {
                setPicked(index);
                setEdited(formOf(app.config));
              }}
            >
              {app.name}
              {app.folder && <span className="font-mono text-muted-foreground">{app.folder}</span>}
            </Button>
          ))}
        </div>
      )}
      {notes.length > 0 && (
        <ul aria-label="About this project's own setup" className="grid list-disc gap-1 pl-4 text-xs text-muted-foreground">
          {notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      )}
      {ai.offered && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs">
          {ai.asking ? (
            <Button key="stop" type="button" size="xs" variant="outline" onClick={ai.stop}>
              <Square /> Stop
            </Button>
          ) : (
            <Button key="ask" type="button" size="xs" variant="outline" onClick={() => void ai.ask()}>
              <Sparkles /> Work it out with the AI
            </Button>
          )}
          <p role="status" className={ai.said?.problem ? "text-destructive" : "text-muted-foreground"}>
            {ai.asking ? "Reading the project…" : ai.said?.text}
          </p>
        </div>
      )}
      {field("dev", "Start command", "npm run dev")}
      {field("install", "Install command (optional)", "npm install")}
      {form.install.trim() && field("installed", "What it makes", "node_modules", "When this file or folder is there, installing is skipped. Leave it empty to install at every start.")}
      <div className="grid gap-4 sm:grid-cols-[8rem_1fr]">
        <div className="grid content-start gap-1.5">
          <Label htmlFor={`${id}-port`}>Port (optional)</Label>
          <Input id={`${id}-port`} inputMode="numeric" className="font-mono" value={form.port} placeholder="Automatic" onChange={(event) => set({ port: event.target.value.replace(/\D/g, "").slice(0, 5) })} />
        </div>
        {field("tools", "Tools from conda-forge (optional)", "julia, go=1.22", "Languages and programs this sandbox doesn't have.")}
      </div>
      <fieldset className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <legend className="mb-1.5 text-sm font-medium">Databases to start with it</legend>
        {DATABASE_KINDS.map((kind) => (
          <div key={kind} className="flex items-center gap-2">
            <Checkbox
              id={`${id}-${kind}`}
              checked={form.databases.includes(kind)}
              onCheckedChange={(on) => set({ databases: on === true ? [...form.databases, kind] : form.databases.filter((each) => each !== kind) })}
            />
            <Label htmlFor={`${id}-${kind}`} className="text-xs font-normal">
              {DATABASES[kind].name}
            </Label>
          </div>
        ))}
      </fieldset>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="sm" disabled={!form.dev.trim()}>
          <Play /> Save and start
        </Button>
        <Button type="button" size="sm" variant="outline" disabled={!form.dev.trim()} onClick={() => save(false)}>
          <Save /> Save
        </Button>
        {onCancel && (
          <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        )}
        <span className="text-xs text-muted-foreground">
          Kept in <code className="font-mono">{ROOM_CONFIG_PATH}</code>
        </span>
      </div>
    </form>
  );
}
