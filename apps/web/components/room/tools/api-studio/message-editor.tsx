"use client";

import { substituteVariables } from "@codechatter/contracts";
import { Braces, CornerUpLeft, Save, SendHorizontal, X } from "lucide-react";
import { useId, useSyncExternalStore } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

import { jsonProblem } from "./body-editor";
import { withoutSecrets } from "./local-store";
import { addRow, removeRow, updateRow, type RequestData } from "./model";
import { Segmented } from "./segmented";
import { useSocketState } from "./socket-pane";
import { useStudio } from "./studio-context";

/** Names a message by what it says, until someone names it better. */
function nameFor(text: string): string {
  try {
    const value = JSON.parse(text) as Record<string, unknown> | null;
    for (const key of ["type", "event", "action", "op", "method"]) if (typeof value?.[key] === "string" && value[key]) return value[key].slice(0, 60);
  } catch {
    // Plain text, or JSON with {{variables}} in it.
  }
  return text.trim().split(/\s+/).join(" ").slice(0, 40) || "Message";
}

/** What to say over a WebSocket: your own message box, and the messages saved with the request for everyone. */
export function MessageEditor({ request }: { request: RequestData }) {
  const { doc, canEdit, canSend, env, mine, lookup, socketFor } = useStudio();
  const session = socketFor(request.id);
  const connected = useSocketState(session).phase === "open";
  const draft = useSyncExternalStore(session.draft.subscribe, session.draft.snapshot, session.draft.snapshot);
  const uid = useId();
  const loaded = request.messages.find((message) => message.id === draft.from);
  const problem = draft.format === "json" ? jsonProblem(draft.text, lookup) : null;
  const missing = substituteVariables(draft.text, lookup).missing;
  const why = !canSend ? "You can look at this room but not send. Ask the owner for run access." : connected ? "Send (Ctrl+Enter)" : "Connect first";

  /** What's saved is everyone's to read: a secret's value goes back to its name. */
  const shared = () => {
    const text = withoutSecrets(draft.text, env, mine);
    if (text !== draft.text) {
      session.draft.set({ text });
      toast.info("Your secret values were put back as {{variables}}: saved messages are shared.");
    }
    return text;
  };
  const save = () => {
    const text = shared();
    session.draft.set({ from: addRow(doc, request.id, "messages", { key: nameFor(text), value: text, enabled: true }) });
  };
  const format = () => {
    try {
      session.draft.set({ text: JSON.stringify(JSON.parse(draft.text), null, 2) });
    } catch (error) {
      toast.error(`Can't format this: ${error instanceof Error ? error.message : "it isn't valid JSON"}. Fill in or quote any {{variables}} first.`);
    }
  };

  return (
    <div className="flex min-h-full flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b px-3 py-1.5">
        <Segmented
          label="Message format"
          value={draft.format}
          onChange={(next) => session.draft.set({ format: next })}
          options={[
            { id: "text", label: "Text" },
            { id: "json", label: "JSON" },
          ]}
        />
        {draft.format === "json" && (
          <Button size="xs" variant="ghost" onClick={format}>
            <Braces /> Format
          </Button>
        )}
        <span className="ml-auto flex items-center gap-1">
          {canEdit && loaded && loaded.value !== draft.text && (
            <Button size="xs" variant="ghost" onClick={() => updateRow(doc, request.id, "messages", loaded.id, { value: shared() })}>
              <Save /> Update &ldquo;{loaded.key.slice(0, 20)}&rdquo;
            </Button>
          )}
          {canEdit && (
            <Button size="xs" variant="ghost" disabled={!draft.text.trim()} onClick={save}>
              <Save /> {loaded ? "Save as new" : "Save message"}
            </Button>
          )}
          <span title={why}>
            <Button size="xs" disabled={!connected || !canSend} onClick={() => session.send(draft.text)}>
              <SendHorizontal /> Send message
            </Button>
          </span>
        </span>
      </div>
      <textarea
        value={draft.text}
        onChange={(event) => session.draft.set({ text: event.target.value })}
        aria-label="Message"
        aria-describedby={`${uid}-help`}
        placeholder={draft.format === "json" ? '{ "type": "subscribe", "channel": "{{channel}}" }' : "Hello"}
        spellCheck={false}
        autoCapitalize="off"
        autoComplete="off"
        className="block min-h-20 w-full flex-1 resize-none bg-transparent p-3 font-mono text-sm outline-none placeholder:text-muted-foreground"
      />
      {(problem || missing.length > 0) && (
        <p role="status" className="shrink-0 border-t px-3 py-1.5 text-xs text-warning">
          {problem ? `Invalid JSON: ${problem}` : `No value for ${missing.map((name) => `{{${name}}}`).join(", ")}. It's sent as written.`}
        </p>
      )}
      <section aria-label="Saved messages" className="shrink-0 border-t px-3 py-2">
        <h4 id={`${uid}-help`} className="text-xs text-muted-foreground">
          {request.messages.length ? "Saved with this request, for everyone" : "Only you see this box. Save a message to keep it with the request, for everyone."}
        </h4>
        {request.messages.length > 0 && (
          <ul className="mt-1 grid gap-1">
            {request.messages.map((message) => (
              <li key={message.id} className="flex min-w-0 items-center gap-1.5">
                <Input
                  value={message.key}
                  readOnly={!canEdit}
                  aria-label={`Name of saved message ${message.key || "without a name"}`}
                  placeholder="Name"
                  maxLength={120}
                  autoComplete="off"
                  onChange={(event) => updateRow(doc, request.id, "messages", message.id, { key: event.target.value })}
                  className="h-7 w-24 shrink-0 text-sm sm:w-32 md:text-sm"
                />
                <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground" title={message.value.slice(0, 500)}>
                  {message.value.slice(0, 200)}
                </span>
                <Button size="xs" variant="ghost" aria-label={`Use ${message.key || "this message"}`} onClick={() => session.draft.set({ text: message.value, from: message.id, format: /^\s*[[{]/.test(message.value) ? "json" : "text" })}>
                  <CornerUpLeft /> Use
                </Button>
                <Button size="icon-xs" variant="ghost" aria-label={`Send ${message.key || "this message"}`} title={why.replace(" (Ctrl+Enter)", "")} disabled={!connected || !canSend} onClick={() => session.send(message.value)}>
                  <SendHorizontal />
                </Button>
                {canEdit && (
                  <Button size="icon-xs" variant="ghost" aria-label={`Remove ${message.key || "this message"}`} onClick={() => removeRow(doc, request.id, "messages", message.id)}>
                    <X />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
