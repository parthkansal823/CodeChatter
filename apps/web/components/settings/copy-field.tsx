/** Something to copy to another site: a token, an address, a DNS record. */
"use client";

import { Copy } from "lucide-react";
import { useId } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { copyText } from "@/lib/clipboard";

async function copy(text: string, what: string) {
  if (await copyText(text)) toast.success(`${what} copied`);
  else toast.error("Couldn't copy. Select it and copy it by hand.");
}

export function CopyField({ label, value, what, secret }: { label: string; value: string; what: string; secret?: boolean }) {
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
