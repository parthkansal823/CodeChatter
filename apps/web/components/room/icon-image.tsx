/** One drawing from public/file-icons (the Material Icon Theme's), by its name there. Files and folders go through file-icon.tsx, which knows whose is whose. */
import { cn } from "@/lib/utils";

export function IconImage({ icon, light = false, className }: { icon: string; /** It has another drawing for a light background. */ light?: boolean; className?: string }) {
  const image = (name: string, more?: string) => (
    // eslint-disable-next-line @next/next/no-img-element -- a small static SVG: there's nothing for next/image to do
    <img src={`/file-icons/${name}.svg`} alt="" aria-hidden width={16} height={16} loading="lazy" decoding="async" draggable={false} className={cn("pointer-events-none size-4 shrink-0 select-none", className, more)} />
  );
  // Only the one that shows is fetched: a lazy image that's hidden never is.
  return light ? <>{image(`${icon}_light`, "dark:hidden")}{image(icon, "hidden dark:block")}</> : image(icon);
}
