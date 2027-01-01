"use client";

import { HTTP_METHODS, substituteVariables, type BodyMode, type HttpMethod } from "@codechatter/contracts";
import { Cable, Code2, Copy, Ellipsis, Send, Square, Trash2, Unplug } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";

import { PresenceAvatar } from "@/components/presence/presence";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Kbd } from "@/components/ui/kbd";
import { Switch } from "@/components/ui/switch";

import { AuthEditor } from "./auth-editor";
import { BodyEditor } from "./body-editor";
import { CompactSelect } from "./compact-select";
import { ExampleEditor } from "./example-editor";
import { methodTone } from "./format";
import { MessageEditor } from "./message-editor";
import { KeyValueTable } from "./key-value-table";
import { duplicateRequest, renameNode, setField, setMethod, type RequestData } from "./model";
import { useSocketState } from "./socket-pane";
import { StudioTabs, TabCount } from "./studio-tabs";
import { ScriptsEditor } from "./scripts-editor";
import { useStudio } from "./studio-context";
import { TestsEditor } from "./tests-editor";
import { UrlInput } from "./url-input";

type Tab = "message" | "params" | "headers" | "body" | "auth" | "tests" | "scripts" | "example";

const METHODS: Array<{ id: HttpMethod | "WS"; label: string }> = [...HTTP_METHODS.map((id) => ({ id, label: id })), { id: "WS", label: "WebSocket" }];
const BODY_LABELS: Record<BodyMode, string> = { none: "", json: "JSON", text: "Text", form: "Form", multipart: "Multipart", graphql: "GraphQL" };
const NO_RUN = "You can look at this room but not send requests. Ask the owner for run access.";

export function RequestPane({ request }: { request: RequestData }) {
  const { doc, canEdit, canSend, send, cancel, runs, peers, lookup, select, startAt, openDialog, socketFor } = useStudio();
  const isSocket = request.protocol === "ws";
  const [picked, setTab] = useState<Tab | null>(startAt.tab);
  // A WebSocket has no body, tests, scripts or example, and only it has messages.
  const sent = request.examples.find(({ key }) => key === request.sentExample);
  const hidden = (id: Tab) => (isSocket ? id === "body" || id === "tests" || id === "scripts" || id === "example" : id === "message");
  const tab = picked && !hidden(picked) ? picked : isSocket ? "message" : "params";
  const phase = runs[request.id]?.phase;
  const sending = phase === "sending" || phase === "streaming";
  const session = socketFor(request.id);
  const socket = useSocketState(session).phase;
  const here = peers.filter((peer) => peer.requestId === request.id);
  const missing = substituteVariables(request.url, lookup).missing;

  const submit = () => {
    if (!canSend || sending) return;
    if (isSocket) void session.connect();
    else void send(request.id);
  };

  const enabled = (rows: Array<{ enabled: boolean }>) => rows.filter((row) => row.enabled).length;

  return (
    <section aria-label="Request" className="@container flex h-full min-h-0 flex-col">
      <div className="flex h-9 shrink-0 items-center gap-2 border-b px-3">
        <input
          key={`${request.id}-${request.name}`}
          defaultValue={request.name}
          readOnly={!canEdit}
          aria-label="Request name"
          maxLength={120}
          onBlur={(event) => event.target.value.trim() !== request.name && renameNode(doc, request.id, event.target.value)}
          onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()}
          className="h-6 min-w-0 flex-1 rounded-sm bg-transparent px-1 text-sm font-medium outline-none hover:bg-accent focus:bg-accent"
        />
        {here.length > 0 && (
          <div className="flex shrink-0 items-center gap-1.5" aria-label={`Also on this request: ${here.map((p) => p.user.name).join(", ")}`}>
            {here.slice(0, 4).map((peer) => (
              <PresenceAvatar key={peer.user.id} name={peer.user.name} slot={peer.user.slot} image={peer.user.image} size={20} />
            ))}
          </div>
        )}
        <Button size="xs" variant="ghost" onClick={() => openDialog({ kind: "snippets", requestId: request.id })}>
          <Code2 /> Code
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="icon-xs" variant="ghost" aria-label="More actions for this request">
              <Ellipsis />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {canEdit && (
              <DropdownMenuItem
                onSelect={() => {
                  const copy = duplicateRequest(doc, request.id);
                  if (copy) select(copy);
                }}
              >
                <Copy /> Duplicate
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onSelect={() => openDialog({ kind: "snippets", requestId: request.id })}>
              <Code2 /> Code snippets
            </DropdownMenuItem>
            {canEdit && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" onSelect={() => openDialog({ kind: "delete", id: request.id })}>
                  <Trash2 /> Delete
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {/* Where there's little room, the URL has a line of its own. */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-1.5 border-b p-2 @md:flex-nowrap">
        <CompactSelect
          label="Method"
          value={isSocket ? "WS" : request.method}
          onChange={(method: HttpMethod | "WS") => setMethod(doc, request.id, method)}
          options={METHODS}
          disabled={!canEdit}
          className={`w-28 font-mono font-medium ${isSocket ? "" : methodTone(request.method)}`}
        />
        <UrlInput requestId={request.id} onSubmit={submit} className="order-last basis-full @md:order-none @md:basis-0" placeholder={isSocket ? "wss://api.example.com/feed or ws://localhost:3000" : undefined} />
        {isSocket ? (
          socket === "open" || socket === "connecting" ? (
            <Button size="sm" variant="secondary" onClick={() => session.close()}>
              <Unplug /> {socket === "open" ? "Disconnect" : "Cancel"}
            </Button>
          ) : (
            <span title={canSend ? "Connect (Ctrl+Enter)" : NO_RUN}>
              <Button size="sm" variant="brand" disabled={!canSend} onClick={submit}>
                <Cable /> Connect
              </Button>
            </span>
          )
        ) : sending ? (
          <Button size="sm" variant="secondary" onClick={() => cancel(request.id)}>
            <Square /> {phase === "streaming" ? "Stop" : "Cancel"}
          </Button>
        ) : (
          <span title={canSend ? "Send (Ctrl+Enter)" : NO_RUN}>
            <Button size="sm" variant="brand" disabled={!canSend} onClick={submit}>
              <Send /> Send
            </Button>
          </span>
        )}
      </div>
      {missing.length > 0 && (
        <p className="shrink-0 border-b bg-panel px-3 py-1 text-xs text-warning">
          No value for {missing.map((name) => `{{${name}}}`).join(", ")}. Pick an environment, or add {missing.length > 1 ? "them" : "it"} under Environments.
        </p>
      )}

      <label className="flex shrink-0 items-center gap-2 border-b px-3 py-1.5 text-xs text-muted-foreground">
        <Switch size="sm" aria-label="Use cookie jar" checked={request.useCookieJar !== false} disabled={!canEdit} onCheckedChange={(checked) => setField(doc, request.id, "useCookieJar", checked)} />
        Use cookie jar
        <span className="ml-auto">{request.useCookieJar !== false ? "Your cookies, for this environment" : "Jar off; a typed Cookie header still applies"}</span>
      </label>

      <StudioTabs
        label="Request"
        value={tab}
        onChange={setTab}
        tabs={[
          { id: "message", label: "Message", hidden: hidden("message") },
          { id: "params", label: <>Params <TabCount n={enabled(request.params)} /></> },
          { id: "headers", label: <>Headers <TabCount n={enabled(request.headers)} /></> },
          { id: "body", label: <>Body {request.body.mode !== "none" && <span className="text-2xs font-normal text-muted-foreground">{BODY_LABELS[request.body.mode]}</span>}</>, hidden: hidden("body") },
          { id: "auth", label: <>Auth {request.auth.type !== "none" && <span className="size-1.5 rounded-full bg-brand" aria-label="Auth is set" />}</> },
          { id: "tests", label: <>Tests <TabCount n={request.assertions.length + request.extracts.length} /></>, hidden: hidden("tests") },
          { id: "scripts", label: <>Scripts {(request.preScript.trim() || request.testScript.trim()) && <span className="size-1.5 rounded-full bg-brand" aria-label="Has a script" />}</>, hidden: hidden("scripts") },
          { id: "example", label: <>Example {sent && <span className="text-2xs font-normal text-muted-foreground">{sent.status}{request.examples.length > 1 && ` +${request.examples.length - 1}`}</span>}</>, hidden: hidden("example") },
        ]}
      >
        <span className="hidden items-center gap-1 text-xs text-muted-foreground lg:flex">
          <Kbd>Ctrl</Kbd>
          <Kbd>Enter</Kbd> {isSocket && socket !== "open" ? "to connect" : "to send"}
        </span>
      </StudioTabs>
      <div role="tabpanel" aria-label={tab} className="min-h-0 flex-1 overflow-auto">
        {tab === "message" && <MessageEditor request={request} />}
        {tab === "params" && <KeyValueTable ownerId={request.id} list="params" rows={request.params} keyLabel="Parameter" addLabel="Add parameter" emptyHint="No query parameters. Add one here or type ?name=value in the URL." />}
        {tab === "headers" && isSocket && <Subprotocols request={request} />}
        {tab === "headers" && <KeyValueTable ownerId={request.id} list="headers" rows={request.headers} keyLabel="Header" addLabel="Add header" suggestHeaders warnSecrets emptyHint={isSocket ? "No headers. The ones that open a WebSocket are added when you connect." : "No headers. Host, Content-Length and a Content-Type for the body are added when you send."} />}
        {tab === "body" && <BodyEditor request={request} />}
        {tab === "auth" && <AuthEditor request={request} />}
        {tab === "tests" && <TestsEditor request={request} />}
        {tab === "scripts" && <ScriptsEditor request={request} />}
        {tab === "example" && <ExampleEditor key={request.id} request={request} />}
      </div>
    </section>
  );
}

/** What the client asks to speak: the server picks one of them. */
function Subprotocols({ request }: { request: RequestData }) {
  const { doc, canEdit } = useStudio();
  const id = useId();
  return (
    <div className="grid gap-1 px-3 pt-3">
      <label htmlFor={id} className="text-xs text-muted-foreground">
        Subprotocols, if the server wants one
      </label>
      <Input
        id={id}
        value={request.subprotocols}
        readOnly={!canEdit}
        placeholder="graphql-transport-ws, mqtt"
        spellCheck={false}
        autoComplete="off"
        maxLength={1000}
        onChange={(event) => setField(doc, request.id, "subprotocols", event.target.value)}
        className="h-7 max-w-md font-mono text-sm md:text-sm"
      />
    </div>
  );
}

export function copyToast(ok: boolean, what: string) {
  if (ok) toast.success(`Copied ${what}.`);
  else toast.error(`Couldn't copy ${what}. Select it and copy by hand.`);
}
