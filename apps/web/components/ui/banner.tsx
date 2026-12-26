/** Something to know, in the page rather than over it: an icon, what happened, and what to do next. Its colour is a status, never decoration. */
import { CircleAlert, CircleCheck, Info, TriangleAlert } from "lucide-react"
import type { ComponentProps, ReactNode } from "react"

import { cn } from "@/lib/utils"

const KIND = {
  info: { icon: Info, className: "border-info/30 bg-info-soft", mark: "text-info" },
  success: { icon: CircleCheck, className: "border-success/30 bg-success-soft", mark: "text-success" },
  warning: { icon: TriangleAlert, className: "border-warning/40 bg-warning-soft", mark: "text-warning" },
  destructive: { icon: CircleAlert, className: "border-destructive/30 bg-destructive-soft", mark: "text-destructive" },
}

type Props = Omit<ComponentProps<"div">, "title"> & {
  kind?: keyof typeof KIND
  title?: ReactNode
  /** A button that deals with it. */
  action?: ReactNode
}

/** Pass `role="alert"` for something that just went wrong, or `role="status"` for something that just happened. */
export function Banner({ kind = "info", title, action, className, children, ...props }: Props) {
  const { icon: Icon, className: colours, mark } = KIND[kind]
  return (
    <div data-slot="banner" className={cn("flex items-start gap-2.5 rounded-lg border px-3 py-2.5 text-sm text-foreground", colours, className)} {...props}>
      <Icon aria-hidden className={cn("mt-0.5 size-4 shrink-0", mark)} />
      <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        {title && <p className="font-medium">{title}</p>}
        {children}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  )
}
