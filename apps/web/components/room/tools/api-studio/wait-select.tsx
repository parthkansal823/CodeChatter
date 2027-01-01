/** How long the mock server waits before it answers, for one example or for all of them. */
"use client";

import { MOCK_LONGEST_WAIT_MS } from "@codechatter/workspace-model/api-mock";

import { CompactSelect } from "./compact-select";

const WAITS = [0, 1_000, 2_000, 5_000, MOCK_LONGEST_WAIT_MS];

export function WaitSelect({ label, ms, disabled, onChange }: { label: string; ms: number; disabled: boolean; onChange: (ms: number) => void }) {
  // One that came from elsewhere, such as an import, is shown as it is.
  const waits = [...new Set([...WAITS, ms])].sort((a, b) => a - b);
  return <CompactSelect label={label} value={String(ms)} options={waits.map((wait) => ({ id: String(wait), label: wait ? `After ${wait / 1000} s` : "At once" }))} disabled={disabled} onChange={(next) => onChange(Number(next))} className="w-28" />;
}
