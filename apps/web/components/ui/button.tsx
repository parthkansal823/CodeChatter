import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"
import { Slot } from "radix-ui"

// Focus is the global 2px orange outline (globals.css); no per-component ring.
// `brand` (orange, black text) is the one main action a screen exists for: New
// room, Run, Schedule an interview. Never two of them side by side. `default`
// (ink) is every other confirm, `outline` and `ghost` are what's beside them.
const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 rounded-md text-sm font-medium whitespace-nowrap transition-[background-color,border-color,color,scale] duration-150 active:scale-[0.98] aria-busy:cursor-progress disabled:pointer-events-none disabled:opacity-45 aria-invalid:border-destructive [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:bg-primary/85 active:bg-primary/75",
        brand: "bg-brand text-brand-foreground shadow-raised hover:bg-brand-hover active:bg-brand-hover",
        destructive: "bg-destructive text-destructive-foreground hover:bg-destructive/88",
        outline: "border border-foreground/18 bg-card text-foreground shadow-raised hover:border-foreground/35 hover:bg-accent aria-pressed:border-brand aria-pressed:bg-selected",
        secondary: "bg-secondary text-secondary-foreground hover:bg-foreground/14",
        ghost: "text-muted-foreground hover:bg-accent hover:text-foreground active:bg-secondary",
        link: "h-auto px-0 text-foreground underline decoration-border underline-offset-4 hover:decoration-foreground",
      },
      size: {
        default: "h-9 px-4 has-[>svg]:px-3",
        xs: "h-6 gap-1 rounded-sm px-2 text-xs has-[>svg]:px-1.5 [&_svg:not([class*='size-'])]:size-3",
        sm: "h-7 gap-1.5 px-2.5 text-sm has-[>svg]:px-2",
        lg: "h-11 px-6 text-base has-[>svg]:px-5",
        icon: "size-9",
        "icon-xs": "size-6 rounded-sm [&_svg:not([class*='size-'])]:size-3.5",
        "icon-sm": "size-7",
        "icon-lg": "size-11",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

function Button({
  className,
  variant = "default",
  size = "default",
  asChild = false,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean
  }) {
  const Comp = asChild ? Slot.Root : "button"

  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Button, buttonVariants }
