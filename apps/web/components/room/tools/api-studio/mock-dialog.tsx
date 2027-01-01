/** The room's mock server: turning it on, its address, and what it answers. */
"use client";

import { mockAddress } from "@codechatter/contracts";
import { mockRoutesOf, setMockServer, setMockWait, type MockRoute } from "@codechatter/workspace-model/api-mock";
import { Check, Copy } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { useRoom } from "@/components/room/room-context";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { copyText } from "@/lib/clipboard";
import { cn } from "@/lib/utils";

import { useMockToken, useMockWait, useYVersion } from "./connection";
import { methodTone, statusTone } from "./format";
import { apiMaps } from "./model";
import { useStudio } from "./studio-context";
import { WaitSelect } from "./wait-select";

const WHY_NOT = {
  interview: "An interview's room can't have one: anyone with its address could read what's in it.",
  demo: "A demo room can't have one. Make an account, and your own rooms can.",
  organisation: "The room's organisation doesn't allow anything public, and a mock server is open to anyone with its address.",
};

export function MockDialog() {
  const { dialog, openDialog } = useStudio();
  return (
    <Dialog open={dialog?.kind === "mock"} onOpenChange={(open) => !open && openDialog(null)}>
      <DialogContent className="flex max-h-[85dvh] flex-col gap-4 text-[13px] sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Mock server</DialogTitle>
          <DialogDescription>An address that answers with your saved examples, so a frontend can be started before its backend.</DialogDescription>
        </DialogHeader>
        {dialog?.kind === "mock" && <MockPanel />}
      </DialogContent>
    </Dialog>
  );
}

function MockPanel() {
  const { roomId, doc, canEdit } = useStudio();
  const { publicPages } = useRoom().room.policy;
  const token = useMockToken(doc);
  const wait = useMockWait(doc);
  const version = useYVersion(apiMaps(doc).nodes);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the version stands for what's in the document
  const routes = useMemo(() => mockRoutesOf(doc), [doc, version]);
  const allowed = publicPages === "allowed";

  const turn = (on: boolean) => {
    setMockServer(doc, on);
    toast.success(on ? "The mock server is on." : "The mock server is off. Its address no longer answers.");
  };

  return (
    <div className="grid min-h-0 gap-4 overflow-y-auto">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p id="mock-label" className="font-medium">
            Answer at an address
          </p>
          <p id="mock-about" className="mt-0.5 text-xs text-muted-foreground">
            {allowed ? "Anyone with the address gets these examples, without signing in, and nothing else from the room. Turning it off and on again makes a new address." : WHY_NOT[publicPages]}
          </p>
        </div>
        {/* One that was on before can always be turned off. */}
        <Switch aria-labelledby="mock-label" aria-describedby="mock-about" checked={Boolean(token)} disabled={!canEdit || (!allowed && !token)} onCheckedChange={turn} />
      </div>
      {token && allowed && <Address address={mockAddress(window.location.origin, { roomId, token })} example={routes.find((route) => route.example && route.method === "GET") ?? null} />}
      {allowed && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <div className="min-w-0 flex-1 basis-56">
            <p className="font-medium">Every answer comes</p>
            <p className="mt-0.5 text-xs text-muted-foreground">Make it slow to see your frontend&apos;s loading states. An example can have a longer wait of its own.</p>
          </div>
          <WaitSelect label="Every answer comes" ms={wait} disabled={!canEdit} onChange={(ms) => setMockWait(doc, ms)} />
        </div>
      )}
      <Answers routes={routes} />
    </div>
  );
}

function Address({ address, example }: { address: string; example: MockRoute | null }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    if (await copyText(address)) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } else toast.message(address);
  };
  return (
    <div className="grid gap-2">
      <div className="flex gap-1.5">
        <Input readOnly aria-label="Mock server address" value={address} onFocus={(event) => event.currentTarget.select()} className="h-7 font-mono text-xs md:text-xs" />
        <Button size="sm" variant="outline" onClick={copy}>
          {copied ? <Check /> : <Copy />} {copied ? "Copied" : "Copy"}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        Use it in your frontend where the backend&apos;s address goes{example && example.path !== "/" ? <>, so that <code className="font-mono break-all">{example.path}</code> comes after it</> : null}. What you change here is there a few seconds later.
      </p>
    </div>
  );
}

/** Each saved request, and what it answers. Choosing one opens its example. */
function Answers({ routes }: { routes: MockRoute[] }) {
  const { select, openDialog } = useStudio();
  const without = routes.filter(({ example }) => !example).length;
  if (routes.length === 0) return <p className="text-xs text-muted-foreground">There are no saved requests to answer yet. Add one, and write its example.</p>;
  return (
    <div className="grid min-h-0 gap-1.5">
      <p className="text-xs text-muted-foreground">{without === 0 ? "Every request has an example." : without === routes.length ? "No request has an example yet. Choose one to write it." : `${routes.length - without} of ${routes.length} requests have an example.`}</p>
      <ul aria-label="What it answers" className="divide-y rounded-lg border">
        {routes.map((route) => (
          <li key={route.id}>
            <button
              type="button"
              className="flex min-h-8 w-full items-center gap-2 px-3 py-1 text-left hover:bg-accent focus-visible:bg-accent"
              onClick={() => {
                select(route.id, "example");
                openDialog(null);
              }}
            >
              <span className={cn("w-14 shrink-0 font-mono text-2xs font-semibold", methodTone(route.method as Parameters<typeof methodTone>[0]))}>{route.method}</span>
              <span className="min-w-0 flex-1 truncate font-mono text-xs" title={route.name}>
                {route.path}
                {route.query.length > 0 && <span className="text-muted-foreground">?{route.query.map(([name, value]) => `${name}=${value}`).join("&")}</span>}
              </span>
              {route.example ? (
                <span className="shrink-0 text-xs text-muted-foreground">
                  {route.example.waitMs > 0 && `after ${route.example.waitMs / 1000} s `}
                  <span className={statusTone(route.example.status)}>{route.example.status}</span>
                  {route.examples.length > 1 && <span title={route.examples.map((one) => `${one.status} ${one.name}`).join(", ")}> +{route.examples.length - 1}</span>}
                </span>
              ) : <span className="shrink-0 text-xs text-muted-foreground">No example</span>}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
