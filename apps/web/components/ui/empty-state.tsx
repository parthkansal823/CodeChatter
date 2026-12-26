/** What a place says when there's nothing in it yet: what it's for, why you'd want it, and the button that starts it. */
import type { LucideIcon } from "lucide-react"
import type { ReactNode } from "react"

import { IconTile, type Tone } from "@/components/ui/icon-tile"
import { cn } from "@/lib/utils"

type Props = {
  icon: LucideIcon
  tone?: Tone
  title: string
  /** A sentence or two. More than that belongs in the docs. */
  children?: ReactNode
  /** The way to start: one main button, and maybe a quieter one beside it. */
  actions?: ReactNode
  /** "page" for a whole page or tool, "panel" for a side panel or a card. */
  size?: "page" | "panel"
  /** The heading's level, so the page's outline stays in order. */
  as?: "h1" | "h2" | "h3" | "p"
  className?: string
}

export function EmptyState({ icon, tone = "slate", title, children, actions, size = "page", as: Heading = "h2", className }: Props) {
  const page = size === "page"
  return (
    <div data-slot="empty-state" className={cn("mx-auto flex flex-col items-center text-center", page ? "max-w-md px-6 py-16" : "max-w-xs px-4 py-8", className)}>
      <IconTile icon={icon} tone={tone} size={page ? "lg" : "md"} />
      <Heading className={cn("text-balance", page ? "mt-5 font-wide text-lg font-semibold tracking-[-0.01em]" : "mt-3 text-sm font-medium")}>{title}</Heading>
      {children && <div className={cn("grid gap-2 text-pretty text-muted-foreground", page ? "mt-1.5 text-base" : "mt-1 text-xs")}>{children}</div>}
      {actions && <div className={cn("flex flex-wrap justify-center gap-2", page ? "mt-6" : "mt-4")}>{actions}</div>}
    </div>
  )
}
