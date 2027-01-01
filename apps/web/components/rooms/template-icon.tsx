/** What a template's room is built with, by its logo (public/file-icons, as the files in it have), or its own icon where there's no logo. */
import { IconImage } from "@/components/room/icon-image";
import { IconTile } from "@/components/ui/icon-tile";
import { cn } from "@/lib/utils";

import type { TEMPLATES, TemplateId } from "./templates";

/** Frameworks with no drawing of their own go by their language or what they run on. */
const LOGOS: Partial<Record<TemplateId, string>> = {
  python: "python", node: "nodejs", web: "html", react: "react", expo: "react", flutter: "dart", vue: "vue", svelte: "svelte", nextjs: "next", sveltekit: "svelte", astro: "astro", nuxt: "nuxt", angular: "angular",
  fastify: "nodejs", nestjs: "nest", gin: "go", axum: "rust", "spring-boot": "java", laravel: "laravel", rails: "ruby", aspnet: "csharp", "express-postgres": "nodejs", fastapi: "python", flask: "python", django: "django",
  research: "tex", kubernetes: "kubernetes",
};

export function TemplateIcon({ template, size = "md" }: { template: (typeof TEMPLATES)[number]; size?: "sm" | "md" }) {
  const logo = LOGOS[template.id];
  if (!logo) return <IconTile icon={template.icon} tone={template.tone} size={size} />;
  return (
    <span aria-hidden data-slot="icon-tile" className={cn("grid shrink-0 place-items-center bg-tone-slate-soft", size === "sm" ? "size-7 rounded-md" : "size-9 rounded-lg")}>
      <IconImage icon={logo} light={logo === "next"} className={size === "sm" ? "size-[18px]" : "size-[22px]"} />
    </span>
  );
}
