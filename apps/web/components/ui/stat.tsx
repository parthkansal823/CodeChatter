/** One number and what it counts. `StatRow` lines several up as one strip, since they're read together. */
import type { ReactNode } from "react"

import { cn } from "@/lib/utils"

export function StatRow({ label, className, children }: { label?: string; className?: string; children: ReactNode }) {
  return (
    <dl aria-label={label} className={cn("grid grid-cols-2 gap-px overflow-hidden max-sm:*:last:nth-[odd]:col-span-2 rounded-xl border bg-border shadow-raised sm:auto-cols-fr sm:grid-flow-col sm:grid-cols-none", className)}>
      {children}
    </dl>
  )
}

export function Stat({ label, value, note }: { label: string; value: ReactNode; note?: ReactNode }) {
  return (
    <div className="bg-card px-4 py-3">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-xl font-semibold tracking-[-0.01em]">
        {value}
        {note && <span className="block text-xs font-normal tracking-normal text-muted-foreground">{note}</span>}
      </dd>
    </div>
  )
}
