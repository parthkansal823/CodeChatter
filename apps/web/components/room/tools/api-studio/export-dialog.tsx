/** Takes the saved requests, or a folder of them, out as files that Postman imports, and Import here too (workspace-model: postman.ts). */
"use client";

import { postmanCollection, postmanEnvironment } from "@codechatter/workspace-model/postman";
import { Download } from "lucide-react";
import type { ReactNode } from "react";

import { useRoom } from "@/components/room/room-context";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

import { downloadText } from "./format";
import { apiMaps, findItem } from "./model";
import { useStudio } from "./studio-context";

const many = (count: number, one: string, more = `${one}s`) => `${count} ${count === 1 ? one : more}`;
/** A few names, and how many more there are. */
const named = (names: string[]) => (names.length > 3 ? `${names.slice(0, 3).join(", ")} and ${names.length - 3} more` : names.join(", "));
/** Windows can't hold these in a file's name. */
const fileName = (name: string) => name.replace(/[\\/:*?"<>|\p{Cc}]+/gu, "-").trim() || "Untitled";
const save = (name: string, kind: "collection" | "environment", value: unknown) => downloadText(`${fileName(name)}.postman_${kind}.json`, `${JSON.stringify(value, null, 2)}\n`);

export function ExportDialog() {
  const { dialog, openDialog } = useStudio();
  const folderId = dialog?.kind === "export" ? dialog.folderId : null;
  return (
    <Dialog open={dialog?.kind === "export"} onOpenChange={(open) => !open && openDialog(null)}>
      <DialogContent className="flex max-h-[85dvh] flex-col gap-4 text-[13px] sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Export for Postman</DialogTitle>
          <DialogDescription>Postman imports these files as they are. So does Import, in another room.</DialogDescription>
        </DialogHeader>
        {dialog?.kind === "export" && <ExportPanel folderId={folderId} />}
      </DialogContent>
    </Dialog>
  );
}

function ExportPanel({ folderId }: { folderId: string | null }) {
  const { doc, tree, environments } = useStudio();
  const { room } = useRoom();
  const name = (folderId && findItem(tree, folderId)?.name) || room.name;
  const make = () => postmanCollection(apiMaps(doc).nodes.toJSON() as Record<string, Record<string, unknown>>, { name, folder: folderId });
  const made = make();
  const secrets = environments.some((env) => env.variables.some((variable) => variable.secret));

  return (
    <div className="grid min-h-0 gap-3 overflow-y-auto">
      {made.withCredentials.length > 0 && (
        <Banner kind="warning" className="text-xs">
          {named(made.withCredentials)} {made.withCredentials.length === 1 ? "has" : "have"} a password, token or key written in {made.withCredentials.length === 1 ? "it" : "them"}, and it goes into the file. Before you pass the file on, put it in a secret variable.
        </Banner>
      )}
      <ul className="divide-y rounded-lg border">
        <Row name={name} note={made.requests ? `${many(made.requests, "request")}${made.folders ? ` in ${many(made.folders, "folder")}` : ""}` : "No requests that Postman can hold"}>
          <Button size="sm" variant="brand" disabled={!made.requests} aria-label={`Download the collection ${name}`} onClick={() => save(name, "collection", make().collection)}>
            <Download /> Download
          </Button>
        </Row>
        {environments.map((env) => (
          <Row key={env.id} name={env.name} note={`Environment, ${many(env.variables.length, "variable")}`}>
            <Button size="sm" variant="outline" aria-label={`Download the environment ${env.name}`} onClick={() => save(env.name, "environment", postmanEnvironment(env))}>
              <Download /> Download
            </Button>
          </Row>
        ))}
      </ul>
      <div className="grid gap-1.5 text-xs text-muted-foreground">
        {made.sockets.length > 0 && <p>Left out, as a Postman collection can&apos;t hold WebSocket requests: {named(made.sockets)}.</p>}
        <p>Checks and saved values become the lines of a test script. Files in forms go by name only.{secrets && " Secret values stay on each person's device, so an environment has only their names."}</p>
      </div>
    </div>
  );
}

function Row({ name, note, children }: { name: string; note: string; children: ReactNode }) {
  return (
    <li className="flex items-center gap-3 px-3 py-2">
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium">{name}</p>
        <p className="text-xs text-muted-foreground">{note}</p>
      </div>
      {children}
    </li>
  );
}
