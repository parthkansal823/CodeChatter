/** Turning a call into a test case: what the answer should do, where the case goes, and what to know about it first. */
"use client";

import { checkNeedsValue, EVAL_CHECK_TYPES, EVAL_LIMITS, type AiPromptModels, type AiTrace, type EvalCheckType } from "@codechatter/contracts";
import { ClipboardCheck } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type * as Y from "yjs";

import { useYVersion } from "@/components/room/tools/api-studio/connection";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

import { CHECKS } from "./evals-model";
import { promptsOf } from "./model";
import { addTest, answerPasses, placeFor, testName, testNotes, turnsOf } from "./trace-to-test";

type Props = { trace: AiTrace; doc: Y.Doc; models: AiPromptModels | undefined; onOpen: (promptId: string) => void };

function TestForm({ trace, doc, models, turns, onAdded, onCancel }: Omit<Props, "onOpen"> & { turns: NonNullable<ReturnType<typeof turnsOf>>; onAdded: (id: string, name: string) => void; onCancel: () => void }) {
  const [name, setName] = useState(() => testName(turns));
  const [type, setType] = useState<EvalCheckType>("contains");
  const [value, setValue] = useState("");
  const version = useYVersion(promptsOf(doc));
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `version` moves when a prompt does
  const place = useMemo(() => placeFor(doc, turns), [doc, turns, version]);
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => first.current?.select(), []);
  const passes = answerPasses(trace, type, value);
  const full = place.kind === "prompt" && place.full;
  const model = models?.models.includes(trace.model) ? trace.model : (models?.default ?? "");
  return (
    <form
      aria-label="Make it a test"
      className="grid gap-2 rounded-md border bg-panel p-2"
      onSubmit={(event) => {
        event.preventDefault();
        onAdded(addTest(doc, place, { name: name.trim() || testName(turns), check: { type, value: checkNeedsValue(type) ? value.trim() : "" } }, model), place.name);
      }}
    >
      <label className="grid gap-0.5">
        Name
        <Input ref={first} value={name} maxLength={EVAL_LIMITS.nameChars} className="h-6 text-xs" onChange={(event) => setName(event.target.value)} />
      </label>
      <div className="grid gap-0.5">
        <span>A good answer</span>
        <div className="flex flex-wrap items-center gap-1">
          <select aria-label="What to check" value={type} className="h-6 w-40 shrink-0 rounded-sm border bg-background px-1 text-xs" onChange={(event) => setType(event.target.value as EvalCheckType)}>
            {EVAL_CHECK_TYPES.map((one) => (
              <option key={one} value={one}>
                {CHECKS[one].label}
              </option>
            ))}
          </select>
          {checkNeedsValue(type) && (
            <Input
              aria-label="What to look for"
              required
              pattern={type === "latency" ? "\\s*\\d+\\s*" : ".*\\S.*"}
              title={type === "latency" ? "A whole number of milliseconds" : "What a good answer has"}
              inputMode={type === "latency" ? "numeric" : undefined}
              value={value}
              maxLength={EVAL_LIMITS.checkChars}
              placeholder={CHECKS[type].placeholder}
              spellCheck={false}
              className="h-6 min-w-40 flex-1 font-mono text-xs"
              onChange={(event) => setValue(event.target.value)}
            />
          )}
        </div>
        <p role="status" className="min-h-4 text-muted-foreground">
          {passes === true && "The answer it gave passes this."}
          {passes === false && "The answer it gave fails this, so a run will show when it's put right."}
        </p>
      </div>
      {full ? (
        <p className="text-destructive">
          “{place.name}” has {EVAL_LIMITS.cases} test cases, which is as many as it can. Remove one in Evals first.
        </p>
      ) : (
        <p className="break-words text-muted-foreground">
          {place.kind === "prompt" ? `It goes to “${place.name}”, the prompt this call fits.` : `It goes to a new prompt, “${place.name}”, with the last message as {{${Object.keys(place.prompt.values)[0]}}}.`}
        </p>
      )}
      {testNotes(trace).map((note) => (
        <p key={note} className="text-muted-foreground">
          {note}
        </p>
      ))}
      <div className="flex gap-1">
        <Button type="submit" size="xs" disabled={full}>
          Add the test
        </Button>
        <Button type="button" size="xs" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

export function MakeTest({ trace, doc, models, onOpen }: Props) {
  const [open, setOpen] = useState(false);
  const [cancelled, setCancelled] = useState(false);
  const [added, setAdded] = useState<{ id: string; name: string } | null>(null);
  const turns = useMemo(() => (trace.input && trace.source !== "embedding" ? turnsOf(trace.input) : null), [trace]);
  if (trace.hidden || !trace.input || trace.source === "embedding") return null;
  if (!turns) return <p className="text-muted-foreground">This call has a tool&apos;s results in it, or doesn&apos;t end with a message from the user, so it can&apos;t be made a test.</p>;
  if (added)
    return (
      <p role="status" className="flex flex-wrap items-center gap-2">
        Added to “{added.name}”.
        <Button autoFocus size="xs" variant="outline" onClick={() => onOpen(added.id)}>
          Open it in Evals
        </Button>
      </p>
    );
  if (open)
    return (
      <TestForm
        trace={trace}
        doc={doc}
        models={models}
        turns={turns}
        onCancel={() => {
          setCancelled(true);
          setOpen(false);
        }}
        onAdded={(id, name) => setAdded({ id, name })}
      />
    );
  return (
    <div>
      <Button autoFocus={cancelled} size="xs" variant="outline" onClick={() => setOpen(true)}>
        <ClipboardCheck /> Make it a test
      </Button>
    </div>
  );
}
