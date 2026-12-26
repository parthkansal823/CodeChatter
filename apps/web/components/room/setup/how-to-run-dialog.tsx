/** Run, for a file nothing says how to run: any language, by its own command. It's kept in room.json, so the next one like it just runs. */
"use client";

import { runKeyFor } from "@codechatter/contracts";
import type { TreeNode } from "@codechatter/workspace-model";
import { Play } from "lucide-react";
import { useId, useState } from "react";

import { useRoom } from "@/components/room/room-context";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";

import { readRoomConfig, toolsIn, updateRoomConfig } from "./room-config";

export function HowToRunDialog({ file, onRun, onClose }: { file: TreeNode; onRun: () => void; onClose: () => void }) {
  const { doc, me } = useRoom();
  const id = useId();
  const kind = runKeyFor(file.path);
  const [command, setCommand] = useState("");
  const [tools, setTools] = useState(() => readRoomConfig(doc)?.tools?.join(", ") ?? "");
  const [scope, setScope] = useState<"kind" | "file">("kind");
  const [error, setError] = useState<string | null>(null);

  const save = () => {
    const key = scope === "kind" ? kind : file.path;
    const problem = updateRoomConfig(doc, { run: { ...readRoomConfig(doc)?.run, [key]: command.trim() }, tools: toolsIn(tools) }, me.user.id);
    if (problem) return setError(problem);
    onClose();
    onRun();
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>How should {file.name} run?</DialogTitle>
          <DialogDescription>Any language works: give the command that runs it. The room remembers it for everyone.</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (command.trim()) save();
          }}
        >
          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-command`}>Command</Label>
            <Input id={`${id}-command`} autoFocus spellCheck={false} maxLength={1000} className="font-mono" value={command} placeholder="mytool run {file}" onChange={(event) => setCommand(event.target.value)} />
            <p className="text-xs text-muted-foreground">
              <code className="font-mono">{"{file}"}</code> is the file, and <code className="font-mono">{"{name}"}</code> is it without its extension.
            </p>
          </div>
          <RadioGroup aria-label="Use it for" className="gap-2" value={scope} onValueChange={(value) => setScope(value as "kind" | "file")}>
            {[
              { value: "kind", label: kind.startsWith(".") ? `Every ${kind} file` : `Every file called ${kind}` },
              { value: "file", label: `Only ${file.path}` },
            ].map((choice) => (
              <div key={choice.value} className="flex items-center gap-2">
                <RadioGroupItem id={`${id}-from-${choice.value}`} value={choice.value} />
                <Label htmlFor={`${id}-from-${choice.value}`} className="font-normal">
                  {choice.label}
                </Label>
              </div>
            ))}
          </RadioGroup>
          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-tools`}>Tools it needs (optional)</Label>
            <Input id={`${id}-tools`} spellCheck={false} className="font-mono" value={tools} placeholder="julia, go=1.22" onChange={(event) => setTools(event.target.value)} />
            <p className="text-xs text-muted-foreground">
              Packages from{" "}
              <a className="underline underline-offset-2" href="https://conda-forge.org/packages" target="_blank" rel="noreferrer">
                conda-forge
              </a>
              , installed in the room the first time. The owner needs to have package installs on.
            </p>
          </div>
          {error && (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!command.trim()}>
              <Play /> Save and run
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
