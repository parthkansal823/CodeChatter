/** Connecting your own agent (n8n's Nod, or another MCP client) to your rooms: the address, a token shown once, what it may do, and removing it. */
"use client";

import { AGENT_LIMITS, CreateAgentToken, type AgentAccess, type AgentTokenView, type CreatedAgentToken } from "@codechatter/contracts";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bot, Copy, Plus } from "lucide-react";
import { useId, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";

import { PageHeader } from "@/components/app/app-shell";
import { useRooms } from "@/components/rooms/use-rooms";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { IconTile } from "@/components/ui/icon-tile";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError, api } from "@/lib/api";
import { copyText } from "@/lib/clipboard";
import { formatRelativeTime } from "@/lib/format";

const KEY = ["agents"] as const;
const ACCESS: Record<AgentAccess, { label: string; description: string }> = {
  read: { label: "Look only", description: "Read files and the chat, and search." },
  edit: { label: "Edit", description: "Also change files and post in the chat." },
  run: { label: "Edit and run", description: "Also run commands in the room's sandbox." },
};
const DAYS = { "7": "7 days", "30": "30 days", "90": "90 days", "365": "A year" } as const;
const detail = (error: unknown) => (error instanceof ApiError ? (error.errors?.[0]?.message ?? error.detail) : "Couldn't do that. Try again.");

const noChanges = () => () => {};

async function copy(text: string, what: string) {
  if (await copyText(text)) toast.success(`${what} copied`);
  else toast.error("Couldn't copy. Select it and copy it by hand.");
}

function CopyField({ label, value, what, secret }: { label: string; value: string; what: string; secret?: boolean }) {
  const id = useId();
  return (
    <div className="grid gap-1.5">
      <label htmlFor={id} className="text-xs font-medium">{label}</label>
      <div className="flex gap-2">
        <Input id={id} value={value} readOnly autoComplete="off" spellCheck={false} className="min-w-0 font-mono" onFocus={(event) => event.target.select()} />
        <Button type="button" variant={secret ? "default" : "outline"} aria-label={`Copy the ${what.toLowerCase()}`} onClick={() => void copy(value, what)}><Copy aria-hidden />Copy</Button>
      </div>
    </div>
  );
}

function ConnectDialog({ onClose, onMade }: { onClose: () => void; onMade: (made: CreatedAgentToken) => void }) {
  const id = useId();
  const rooms = useRooms();
  const [name, setName] = useState("Nod");
  const [access, setAccess] = useState<AgentAccess>("read");
  const [every, setEvery] = useState(true);
  const [chosen, setChosen] = useState<string[]>([]);
  const [days, setDays] = useState<keyof typeof DAYS>("90");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mine = (rooms.data ?? []).filter((room) => room.kind === "workspace");

  async function connect() {
    const input = CreateAgentToken.safeParse({ name, access, rooms: every ? null : chosen, days: Number(days) });
    if (!input.success) return setError(input.error.issues[0]?.message ?? "Check the settings.");
    setBusy(true);
    setError(null);
    try {
      onMade(await api<CreatedAgentToken>("/api/me/agents", { method: "POST", json: input.data }));
    } catch (failure) {
      setError(detail(failure));
      setBusy(false);
    }
  }
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Connect an agent</DialogTitle>
          <DialogDescription>It can never do more than you can in a room.</DialogDescription>
        </DialogHeader>
        <form noValidate className="grid gap-5" onSubmit={(event) => { event.preventDefault(); void connect(); }}>
          <div className="grid gap-1.5">
            <label htmlFor={`${id}-name`} className="text-xs font-medium">Name</label>
            <Input id={`${id}-name`} value={name} maxLength={AGENT_LIMITS.nameChars} autoComplete="off" onChange={(event) => setName(event.target.value)} aria-describedby={`${id}-name-help`} />
            <p id={`${id}-name-help`} className="text-xs text-muted-foreground">People see it when the agent posts in the chat.</p>
          </div>
          <fieldset className="grid gap-2">
            <legend className="mb-2 text-xs font-medium">What it may do</legend>
            <RadioGroup value={access} onValueChange={(value) => setAccess(value as AgentAccess)} aria-label="What it may do" className="grid gap-2">
              {(Object.keys(ACCESS) as AgentAccess[]).map((key) => (
                <label key={key} className="flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2.5 hover:bg-accent has-data-[state=checked]:border-brand has-data-[state=checked]:bg-selected">
                  <RadioGroupItem value={key} className="mt-0.5" aria-label={ACCESS[key].label} aria-describedby={`${id}-${key}`} />
                  <span className="grid gap-0.5"><span className="font-medium">{ACCESS[key].label}</span><span id={`${id}-${key}`} className="text-xs text-muted-foreground">{ACCESS[key].description}</span></span>
                </label>
              ))}
            </RadioGroup>
          </fieldset>
          <fieldset className="grid gap-1">
            <legend className="mb-2 text-xs font-medium">Where</legend>
            <label className="flex min-h-7 items-center gap-2"><Checkbox checked={every} onCheckedChange={(checked) => setEvery(checked === true)} />Every room I&apos;m in, and ones I join later</label>
            {!every && (
              <div className="grid max-h-44 gap-0.5 overflow-y-auto rounded-lg border p-2" role="group" aria-label="Rooms">
                {mine.map((room) => (
                  <label key={room.id} className="flex min-h-7 items-center gap-2">
                    <Checkbox checked={chosen.includes(room.id)} onCheckedChange={(checked) => setChosen((current) => (checked === true ? [...current, room.id] : current.filter((other) => other !== room.id)))} />
                    <span className="min-w-0 truncate">{room.name}</span>
                    <span className="ml-auto font-mono text-xs text-muted-foreground">{room.id}</span>
                  </label>
                ))}
                {mine.length === 0 && <p className="px-1 py-2 text-xs text-muted-foreground">{rooms.isPending ? "Loading your rooms…" : "You're not in any rooms yet."}</p>}
              </div>
            )}
          </fieldset>
          <div className="grid gap-1.5">
            <label htmlFor={`${id}-days`} className="text-xs font-medium">Stops working after</label>
            <Select value={days} onValueChange={(value) => setDays(value as keyof typeof DAYS)}>
              <SelectTrigger id={`${id}-days`} className="w-40"><SelectValue /></SelectTrigger>
              <SelectContent>{Object.entries(DAYS).map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={busy}>{busy ? "Making a token…" : "Make a token"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function TokenDialog({ made, address, onClose }: { made: CreatedAgentToken; address: string; onClose: () => void }) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg" onInteractOutside={(event) => event.preventDefault()}>
        <DialogHeader>
          <DialogTitle>Give these to {made.agent.name}</DialogTitle>
          <DialogDescription>The token is shown only now. Anyone who has it can do what you allowed.</DialogDescription>
        </DialogHeader>
        <CopyField label="Access token" value={made.token} what="Token" secret />
        <CopyField label="Server URL" value={address} what="Address" />
        <Steps />
        <DialogFooter><Button onClick={onClose}>I&apos;ve saved it</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Steps() {
  return (
    <ol className="grid list-decimal gap-1 pl-5 text-pretty text-muted-foreground marker:text-foreground">
      <li>In Nod, open <strong className="font-medium text-foreground">Apps</strong> and choose <strong className="font-medium text-foreground">Connect MCP</strong>.</li>
      <li>Name it CodeChatter and paste the server URL.</li>
      <li>Choose <strong className="font-medium text-foreground">Access token</strong>, continue, and paste the token.</li>
      <li>Ask Nod something, such as “What&apos;s in my CodeChatter rooms?”</li>
    </ol>
  );
}

/** `now` is when the list came, so that drawing it again says the same. */
function AgentRow({ agent, now, onRemove }: { agent: AgentTokenView; now: number; onRemove: () => void }) {
  const over = new Date(agent.expiresAt).getTime() < now;
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 px-5 py-3.5">
      <IconTile icon={Bot} tone="teal" />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-2 font-medium"><span className="[overflow-wrap:anywhere]">{agent.name}</span><Badge variant="outline">{ACCESS[agent.access].label}</Badge>{over && <Badge variant="destructive">Expired</Badge>}</p>
        <p className="mt-0.5 text-xs text-muted-foreground [overflow-wrap:anywhere]">
          {agent.rooms ? `In ${agent.rooms.join(", ")}` : "In every room you're in"}
          {" · "}
          {agent.lastUsedAt ? `Used ${formatRelativeTime(agent.lastUsedAt)}` : "Not used yet"}
          {" · "}
          {over ? "Stopped" : "Until"} <time dateTime={agent.expiresAt}>{new Date(agent.expiresAt).toLocaleDateString(undefined, { dateStyle: "medium" })}</time>
        </p>
      </div>
      <Button size="sm" variant="outline" aria-label={`Remove ${agent.name}`} onClick={onRemove}>Remove</Button>
    </li>
  );
}

export function Agents() {
  const client = useQueryClient();
  const agents = useQuery({ queryKey: KEY, queryFn: ({ signal }) => api<AgentTokenView[]>("/api/me/agents", { signal }) });
  const [connecting, setConnecting] = useState(false);
  // Only here, never in the query cache: it's gone when the dialog closes.
  const [made, setMade] = useState<CreatedAgentToken | null>(null);
  const [removing, setRemoving] = useState<AgentTokenView | null>(null);
  // Known in the browser only: the page is drawn on the server first.
  const site = useSyncExternalStore(noChanges, () => window.location.origin, () => "");
  const address = `${site}/api/mcp`;

  async function remove(agent: AgentTokenView) {
    try {
      await api(`/api/me/agents/${agent.id}`, { method: "DELETE" });
      toast.success(`${agent.name} is disconnected`);
    } catch (failure) {
      toast.error(detail(failure));
    }
    void client.invalidateQueries({ queryKey: KEY });
  }
  const connect = <Button variant="brand" onClick={() => setConnecting(true)}><Plus aria-hidden />Connect an agent</Button>;
  return (
    <>
      <PageHeader back={{ href: "/settings", label: "Back to settings" }} title="Agents" description="Let your own AI agent work in your rooms: n8n's open-source Nod, or anything else that speaks MCP, such as Claude Code or Cursor." actions={agents.data?.length ? connect : undefined} />
      <div className="grid max-w-3xl min-w-0 gap-6 px-5 py-6 sm:px-8">
        {agents.isPending && <Skeleton className="h-32 w-full" />}
        {agents.isError && <Banner kind="destructive" role="alert" action={<Button size="xs" variant="outline" onClick={() => void agents.refetch()}>Try again</Button>}>{detail(agents.error)}</Banner>}
        {agents.data?.length === 0 && (
          <div className="surface">
            <EmptyState icon={Bot} tone="teal" title="No agents yet" actions={connect}>
              <p>Connect one, and it can read your code, fix a file or run the tests while you do something else.</p>
            </EmptyState>
          </div>
        )}
        {agents.data && agents.data.length > 0 && (
          <>
            <ul aria-label="Your agents" className="surface divide-y overflow-hidden">{agents.data.map((agent) => <AgentRow key={agent.id} agent={agent} now={agents.dataUpdatedAt} onRemove={() => setRemoving(agent)} />)}</ul>
            <section className="surface grid gap-4 p-5" aria-labelledby="agents-how">
              <h2 id="agents-how" className="text-base font-semibold">Connecting Nod</h2>
              <CopyField label="Server URL" value={address} what="Address" />
              <Steps />
            </section>
          </>
        )}
        <section className="surface grid gap-3 p-5" aria-labelledby="agents-cc">
          <h2 id="agents-cc" className="text-base font-semibold">Your own terminal, scripts and CI</h2>
          <p className="text-pretty text-muted-foreground">The same tokens work with <code className="font-mono text-foreground">cc</code>, a small tool that copies a room to a folder, keeps the two the same while you use your own editor, and runs commands in the room&apos;s sandbox. It needs Node.js 20 or later.</p>
          <CopyField label="Get it and log in" value={`curl -O ${site}/cc.mjs && node cc.mjs login ${site}`} what="Command" />
          <p className="text-xs text-muted-foreground">Writing your own program? <a href="/api/v1/openapi.json" className="text-foreground underline underline-offset-2">The API, as OpenAPI</a></p>
        </section>
        <p className="text-xs text-pretty text-muted-foreground">An agent works as you: it loses a room when you do. It can&apos;t enter interview rooms, or rooms whose organisation has the AI off. People in the room see its edits as it makes them, and History keeps the files from before. What it reads goes to the AI model you&apos;ve given it.</p>
      </div>
      {connecting && <ConnectDialog onClose={() => setConnecting(false)} onMade={(result) => { setConnecting(false); setMade(result); void client.invalidateQueries({ queryKey: KEY }); }} />}
      {made && <TokenDialog made={made} address={address} onClose={() => setMade(null)} />}
      <AlertDialog open={removing !== null} onOpenChange={(open) => !open && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader><AlertDialogTitle>Remove {removing?.name}?</AlertDialogTitle><AlertDialogDescription>Its token stops working at once. What it has already changed stays.</AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction variant="destructive" onClick={() => removing && void remove(removing)}>Remove</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
