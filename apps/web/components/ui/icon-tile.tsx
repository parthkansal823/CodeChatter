/** An icon on a soft tile of its kind's colour (a tone from globals.css): what tells apps, templates and empty states apart at a glance. */
import type { LucideIcon } from "lucide-react"

import { cn } from "@/lib/utils"

/** The kinds' colours. Orange isn't one of them: it means "act here". */
export type Tone = "violet" | "blue" | "teal" | "green" | "amber" | "red" | "rose" | "slate"

/** The icon on its own, for dense places (file lists, tabs). */
export const TONE_TEXT: Record<Tone, string> = {
  violet: "text-tone-violet",
  blue: "text-tone-blue",
  teal: "text-tone-teal",
  green: "text-tone-green",
  amber: "text-tone-amber",
  red: "text-tone-red",
  rose: "text-tone-rose",
  slate: "text-tone-slate",
}

export const TONE_TILE: Record<Tone, string> = {
  violet: "bg-tone-violet-soft text-tone-violet",
  blue: "bg-tone-blue-soft text-tone-blue",
  teal: "bg-tone-teal-soft text-tone-teal",
  green: "bg-tone-green-soft text-tone-green",
  amber: "bg-tone-amber-soft text-tone-amber",
  red: "bg-tone-red-soft text-tone-red",
  rose: "bg-tone-rose-soft text-tone-rose",
  slate: "bg-tone-slate-soft text-tone-slate",
}

const SIZE = {
  xs: "size-6 rounded-md [&_svg]:size-3.5",
  sm: "size-7 rounded-md [&_svg]:size-4",
  md: "size-9 rounded-lg [&_svg]:size-[18px]",
  lg: "size-12 rounded-xl [&_svg]:size-6",
}

export function IconTile({ icon: Icon, tone = "slate", size = "md", className }: { icon: LucideIcon; tone?: Tone; size?: keyof typeof SIZE; className?: string }) {
  return (
    <span aria-hidden data-slot="icon-tile" className={cn("grid shrink-0 place-items-center", SIZE[size], TONE_TILE[tone], className)}>
      <Icon />
    </span>
  )
}
