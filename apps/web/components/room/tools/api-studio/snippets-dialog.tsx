"use client";

import {
  generateSnippet,
  generateSocketSnippet,
  resolveRequest,
  resolveSocket,
  SNIPPET_LANGUAGES,
  SOCKET_SNIPPET_LANGUAGES,
  substituteVariables,
  type SnippetLanguage,
  type SocketSnippetLanguage,
  type VariableLookup,
} from "@codechatter/contracts";
import { Copy } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { toast } from "sonner";

import { useRoomFiles } from "@/components/room/editor/room-files";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { copyText } from "@/lib/clipboard";

import { useRequest } from "./connection";
import { roomFileOf } from "./device-files";
import { sensitiveNames } from "./local-store";
import type { RequestData } from "./model";
import { Segmented } from "./segmented";
import { useStudio } from "./studio-context";

/** Nobody's token goes into code that's copied: it runs out within the hour, and whoever has it is you. */
const TOKEN_HERE = { type: "Bearer", access: "YOUR_ACCESS_TOKEN" };

export function SnippetsDialog() {
  const { dialog, openDialog } = useStudio();
  const requestId = dialog?.kind === "snippets" ? dialog.requestId : null;
  return (
    <Dialog open={requestId !== null} onOpenChange={(open) => !open && openDialog(null)}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Code for this request</DialogTitle>
          <DialogDescription>The same request, ready to paste into your own code. Variables are filled in from your environment.</DialogDescription>
        </DialogHeader>
        {requestId && <SnippetBody requestId={requestId} />}
      </DialogContent>
    </Dialog>
  );
}

function SnippetBody({ requestId }: { requestId: string }) {
  const { doc } = useStudio();
  const request = useRequest(doc, requestId);
  if (!request) return <p className="text-sm text-muted-foreground">This request was deleted.</p>;
  return request.protocol === "ws" ? <SocketSnippet request={request} /> : <RequestSnippet request={request} />;
}

function RequestSnippet({ request }: { request: RequestData }) {
  const files = useRoomFiles();
  const generate = (language: SnippetLanguage, lookup: VariableLookup) => {
    const { input, parts } = resolveRequest(request, lookup, TOKEN_HERE);
    // A file of the room's is where it is now, whatever it was called when it was chosen.
    return generateSnippet(language, input, parts && parts.map((part) => (part.file ? { ...part, file: { ...part.file, fileName: roomFileOf(files, part.file)?.path ?? part.file.fileName } } : part)));
  };
  return <Snippet languages={SNIPPET_LANGUAGES} generate={generate} />;
}

function SocketSnippet({ request }: { request: RequestData }) {
  const { socketFor } = useStudio();
  const message = socketFor(request.id).draft.snapshot().text || request.messages[0]?.value || "Hello";
  const generate = (language: SocketSnippetLanguage, lookup: VariableLookup) => generateSocketSnippet(language, resolveSocket(request, lookup, TOKEN_HERE).input, substituteVariables(message, lookup).text);
  return <Snippet languages={SOCKET_SNIPPET_LANGUAGES} generate={generate} />;
}

function Snippet<T extends string>({ languages, generate }: { languages: ReadonlyArray<{ id: T; label: string }>; generate: (language: T, lookup: VariableLookup) => string }) {
  const { env, mine, lookup } = useStudio();
  const [language, setLanguage] = useState<T>(languages[0]!.id);
  const [withSecrets, setWithSecrets] = useState(false);
  const uid = useId();
  const hidden = useMemo(() => sensitiveNames(env, mine), [env, mine]);
  // Secrets stay as {{name}} unless asked for, so what you paste into a chat isn't a credential.
  const code = generate(language, withSecrets ? lookup : (name) => (hidden.has(name) ? undefined : lookup(name)));

  return (
    <div className="grid min-w-0 gap-3">
      <Segmented label="Language" value={language} onChange={setLanguage} options={languages.map((l) => ({ id: l.id, label: l.label }))} />
      <pre aria-label={`${language} code`} className="max-h-80 min-h-32 overflow-auto rounded-md border bg-panel p-3 font-mono text-sm whitespace-pre">
        {code}
      </pre>
      <div className="flex items-center gap-3">
        {hidden.size > 0 && (
          <div className="flex items-center gap-2">
            <Checkbox id={`${uid}-secrets`} checked={withSecrets} onCheckedChange={(checked) => setWithSecrets(checked === true)} />
            <Label htmlFor={`${uid}-secrets`} className="text-sm font-normal">
              Include my secret values
            </Label>
          </div>
        )}
        <Button
          size="sm"
          className="ml-auto"
          onClick={async () => {
            if (await copyText(code)) toast.success("Copied the code.");
            else toast.error("Couldn't copy. Select the code and copy it by hand.");
          }}
        >
          <Copy /> Copy
        </Button>
      </div>
    </div>
  );
}
